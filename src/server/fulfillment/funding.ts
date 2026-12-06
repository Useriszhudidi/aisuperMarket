import { Prisma } from "@prisma/client";
import { z } from "zod";
import { HttpError } from "@/lib/http";
import { canManageFunds } from "@/server/payments/config";
import { isWeChatProvider } from "@/server/payments/wechat/config";
import { channelAmounts, paymentSettlement } from "@/server/payments/wechat/protocol";
import { audit, blockFulfillment, trustedPayment, withFulfillmentOrder, type FulfillmentOrder, type Tx } from "./transaction";

const reference = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{1,119}$/).transform((s) => s.toUpperCase());
const cents = z.number().int().min(0).max(2_147_483_647);
export const fundingInput = z.strictObject({
  bankReference: reference, settlementRef: reference, settledCents: cents.positive(), confirmedCents: cents.positive(),
  refundReserveCents: cents, expiresAt: z.iso.datetime({ offset: true }), attested: z.literal(true),
}).refine((data) => data.refundReserveCents <= data.confirmedCents && data.confirmedCents <= data.settledCents);

export function settlementCeiling(payment: ReturnType<typeof trustedPayment>) {
  if (!isWeChatProvider(payment.provider)) return payment.receipt?.amountCents ?? null;
  const parsed = channelAmounts.safeParse(payment.receipt?.firstEvent.channelAmounts);
  return parsed.success ? paymentSettlement(parsed.data) : null;
}

export async function confirmPurchaseFunding(actorId: string, orderId: string, raw: z.infer<typeof fundingInput>) {
  const input = fundingInput.parse(raw);
  const expiry = new Date(input.expiresAt);
  try {
    return await withFulfillmentOrder(actorId, orderId, canManageFunds, async (tx, order) => {
      const payment = trustedPayment(order);
      if (payment.simulated) throw new HttpError(409, "隔离资金不能授权正式采购。");
      if (order.status !== "OPEN" || !order.procurement || !["PENDING","ON_HOLD","FAILED"].includes(order.procurement.status) ||
          blockFulfillment(order)) throw new HttpError(409, "订单当前不可授权采购。");
      const now = new Date();
      if (expiry <= now || +expiry - +now > 86_400_000) throw new HttpError(400, "授权有效期须在未来 24 小时内。");
      const maximum = settlementCeiling(payment);
      if (maximum === null || input.settledCents > maximum) throw new HttpError(409, "渠道结算金额待财务核查。");
      const prior = await tx.procurementFunding.findUnique({ where: { bankReference: input.bankReference } });
      if (prior) {
        if (prior.orderId === orderId && prior.settledCents === input.settledCents && prior.confirmedCents === input.confirmedCents &&
            prior.refundReserveCents === input.refundReserveCents && prior.settlementRef === input.settlementRef && +prior.expiresAt === +expiry) {
          return { id: prior.id, replayed: true };
        }
        throw new HttpError(409, "该银行资金依据已经使用。");
      }
      const other = await tx.procurementFunding.findFirst({ where: { orderId, expiresAt: { gt: now } }, select: { id: true } });
      if (other) throw new HttpError(409, "订单已有有效资金授权。");
      const { bankReference, settlementRef, settledCents, confirmedCents, refundReserveCents } = input;
      const funding = await tx.procurementFunding.create({ data: { actorId, orderId, bankReference, settlementRef, settledCents,
        confirmedCents, refundReserveCents, expiresAt: expiry, currency: order.currency }, select: { id: true } });
      await audit(tx, actorId, "procurement", order.procurement.id, "VERIFY_PURCHASE_FUNDING", {
        fundingId: funding.id, confirmedCents, refundReserveCents,
      });
      return funding;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new HttpError(409, "资金依据已被使用。");
    throw error;
  }
}

export async function procurementBudget(tx: Tx, order: FulfillmentOrder, amountCents: number, now: Date, validUntil: Date) {
  const funding = await tx.procurementFunding.findFirst({ where: { orderId: order.id, currency: order.currency, expiresAt: { gt: now } },
    orderBy: { verifiedAt: "desc" }, include: { reservations: { where: { status: { in: ["HELD","SPENT"] } },
      select: { amountCents: true, spentCents: true, status: true } } } });
  if (!funding || funding.reservations.some(({ status }) => status === "HELD")) return null;
  const spent = await tx.procurementSpend.aggregate({ where: { procurementId: order.procurement!.id, simulated: false }, _sum: { amountCents: true } });
  if (funding.confirmedCents - funding.refundReserveCents - (spent._sum.amountCents ?? 0) < amountCents) return null;
  return { fundingId: funding.id, orderId: order.id, amountCents, currency: order.currency,
    expiresAt: new Date(Math.min(+funding.expiresAt, +validUntil)) };
}
