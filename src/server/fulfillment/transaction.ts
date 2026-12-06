import { Prisma, type Role } from "@prisma/client";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { lockOrder } from "@/server/orders/lock";
import { env } from "@/lib/env";
import { mockPaymentEnabled } from "@/server/payments/config";

export type Tx = Prisma.TransactionClient;
export const canOperateFulfillment = (role: Role) => role === "OPS" || role === "ADMIN";
export const frozenRefunds = ["REQUESTED", "APPROVED", "PROCESSING", "FAILED", "SUCCEEDED"] as const;
export const fulfillmentOrder = {
  id: true, buyerId: true, status: true, totalCents: true, currency: true, createdAt: true,
  item: true, recipient: { select: { confirmedAt: true } },
  refunds: { where: { status: { in: [...frozenRefunds] } }, select: { id: true, status: true } },
  procurement: { include: { spends: { where: { exception: true }, take: 1, select: { id: true } } } },
  paymentExceptions: { where: { resolvedAt: null }, select: { id: true } },
  payments: { where: { status: "SUCCEEDED" }, select: {
    id: true, provider: true, verifiedAt: true, currency: true, receivedCents: true,
    receipt: { select: { id: true, provider: true, merchantRef: true, externalRef: true, amountCents: true, currencyCode: true, receivedAt: true, firstEvent: { select: { orderId: true, outcome: true, channelAmounts: true } } } },
  } },
} satisfies Prisma.OrderSelect;
export type FulfillmentOrder = Prisma.OrderGetPayload<{ select: typeof fulfillmentOrder }>;

export async function withFulfillmentOrder<T>(actorId: string, orderId: string, access: "staff" | "owner" | ((role: Role, id: string) => boolean),
  run: (tx: Tx, order: FulfillmentOrder, role: Role) => Promise<T>,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        if (!await lockOrder(tx, orderId, access === "owner" ? actorId : undefined)) throw new HttpError(404, "订单不存在。");
        const actor = await tx.user.findUnique({ where: { id: actorId, status: "ACTIVE" }, select: { role: true } });
        if (!actor || (access === "staff" && !canOperateFulfillment(actor.role)) ||
            (typeof access === "function" && !access(actor.role, actorId))) throw new HttpError(403, "无权执行此操作。");
        const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: fulfillmentOrder });
        return await run(tx, order, actor.role);
      }, { isolationLevel: "ReadCommitted", timeout: 12_000 });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2034") throw error;
      if (attempt >= 3) throw new HttpError(409, "订单正在处理，请查询当前状态。");
    }
  }
}

export function trustedPayment(order: FulfillmentOrder) {
  const payment = order.payments.find(({ receipt, ...row }) =>
    row.id === order.procurement?.paymentId && row.verifiedAt && row.receivedCents === order.totalCents &&
    row.currency === order.currency && receipt?.provider === row.provider && receipt.amountCents === order.totalCents &&
    receipt.currencyCode === order.currency && receipt.firstEvent.orderId === order.id && receipt.firstEvent.outcome === "VERIFIED" &&
    (row.provider === "manual" || row.provider === "wechat" || (row.provider === "wechat_test" && env.NODE_ENV !== "production") || (row.provider === "mock" && mockPaymentEnabled)),
  );
  if (!payment) throw new HttpError(409, "订单未完成可信入账核验。");
  return { ...payment, simulated: ["mock", "wechat_test"].includes(payment.provider) };
}

export function blockFulfillment(order: FulfillmentOrder, ignoreRefund = false) {
  if (!ignoreRefund && order.refunds.length) return "订单存在退款冻结。";
  if (order.procurement?.spends.length) return "采购支出存在待核查记录。";
  if (order.paymentExceptions.length) return "订单存在待核验款项。";
  return null;
}

export function audit(tx: Tx, actorId: string, entity: string, entityId: string, action: string, change: Prisma.InputJsonObject = {}) {
  return tx.auditLog.create({ data: { actorId, entity, entityId, action, change } });
}
