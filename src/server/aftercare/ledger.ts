import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";
import type { abnormalInput, feeInput, financeLedgerInput } from "@/lib/aftercare/validation";
import { env } from "@/lib/env";
import { canManageFunds, mockPaymentEnabled } from "@/server/payments/config";
import { audit, trustedPayment, withFulfillmentOrder, type Tx } from "@/server/fulfillment/transaction";

type LedgerInput = z.infer<typeof financeLedgerInput>;

function recordTime(value: string, earliest: Date) {
  const instant = new Date(value);
  if (instant < earliest || instant > new Date()) throw new HttpError(400, "请核对已实际发生的渠道时间。");
  return instant;
}

export async function recordSupplierRecovery(actorId: string, spendId: string, input: LedgerInput) {
  const located = await db.procurementSpend.findUnique({ where: { id: spendId }, select: { procurement: { select: { orderId: true } } } });
  if (!located) throw new HttpError(404, "原采购支出不存在。");
  return withFulfillmentOrder(actorId, located.procurement.orderId, canManageFunds, async (tx, order) => {
    const payment = trustedPayment(order);
    const spend = await tx.procurementSpend.findUniqueOrThrow({ where: { id: spendId } });
    if (spend.simulated !== payment.simulated) throw new HttpError(409, "采购支出来源不匹配。");
    const key = { supplierId: spend.supplierId, externalRef: input.externalRef, simulated: spend.simulated };
    const receivedAt = recordTime(input.occurredAt, spend.occurredAt ?? spend.createdAt);
    const existing = await tx.supplierRecovery.findUnique({ where: { supplierId_externalRef_simulated: key } });
    if (existing) {
      if (existing.spendId !== spendId || existing.amountCents !== input.amountCents || existing.evidenceRef !== input.evidenceRef ||
          +existing.receivedAt !== +receivedAt) throw new HttpError(409, "该追回流水已登记，请核查原记录。");
      return { id: existing.id, replayed: true };
    }
    const previous = await tx.supplierRecovery.aggregate({ where: { spendId }, _sum: { amountCents: true } });
    if (input.amountCents + (previous._sum.amountCents ?? 0) > spend.amountCents) throw new HttpError(409, "追回金额超过原实际采购支出。");
    const saved = await tx.supplierRecovery.create({ data: { ...key, spendId, actorId, amountCents: input.amountCents,
      evidenceRef: input.evidenceRef, receivedAt }, select: { id: true } });
    await audit(tx, actorId, "supplier-recovery", saved.id, "RECORD_RECOVERY", { amountCents: input.amountCents, simulated: spend.simulated });
    return saved;
  });
}

export async function recordPaymentFee(actorId: string, receiptId: string, input: z.infer<typeof feeInput>) {
  const found = await db.paymentReceipt.findUnique({ where: { id: receiptId }, select: { firstEvent: { select: { orderId: true } } } });
  if (!found?.firstEvent.orderId) throw new HttpError(404, "有效入账不存在。");
  return withFulfillmentOrder(actorId, found.firstEvent.orderId, canManageFunds, async (tx, order) => {
    const payment = trustedPayment(order);
    const receipt = await tx.paymentReceipt.findUniqueOrThrow({ where: { id: receiptId } });
    if (payment.receipt?.id !== receipt.id) throw new HttpError(409, "异常实收不计入成交手续费。");
    const occurredAt = recordTime(input.occurredAt, receipt.receivedAt);
    const key = { provider: receipt.provider, merchantRef: receipt.merchantRef, externalRef: input.externalRef, kind: input.kind };
    const existing = await tx.paymentFeeEntry.findUnique({ where: { provider_merchantRef_externalRef_kind: key } });
    if (existing) {
      if (existing.receiptId !== receiptId || existing.amountCents !== input.amountCents || existing.evidenceRef !== input.evidenceRef ||
          +existing.occurredAt !== +occurredAt) throw new HttpError(409, "该手续费流水已登记，请核查原记录。");
      return { id: existing.id, replayed: true };
    }
    if (input.kind === "RECOVERED") {
      if (receipt.provider === "wechat" || receipt.provider === "wechat_test") throw new HttpError(409, "微信手续费追回由渠道的实退证据核算。");
      const totals = await tx.paymentFeeEntry.groupBy({ by: ["kind"], where: { receiptId }, _sum: { amountCents: true } });
      const charged = totals.find(({ kind }) => kind === "CHARGED")?._sum.amountCents ?? 0;
      const recovered = totals.find(({ kind }) => kind === "RECOVERED")?._sum.amountCents ?? 0;
      if (!charged || recovered + input.amountCents > charged) throw new HttpError(409, "追回手续费超出已登记的实付手续费。");
    }
    const saved = await tx.paymentFeeEntry.create({ data: { ...key, actorId, receiptId, occurredAt,
      amountCents: input.amountCents, evidenceRef: input.evidenceRef, simulated: payment.simulated }, select: { id: true } });
    await audit(tx, actorId, "payment-fee", saved.id, "RECORD_FEE", { kind: input.kind, amountCents: input.amountCents, simulated: payment.simulated });
    return saved;
  });
}

export async function recordAbnormalReview(actorId: string, receiptId: string, input: z.infer<typeof abnormalInput>) {
  const found = await db.paymentReceipt.findFirst({ where: { id: receiptId, paymentId: null, firstEvent: { outcome: "EXCEPTION" } },
    select: { id: true, provider: true, firstEvent: { select: { orderId: true } } } });
  if (!found || (found.provider === "mock" && !mockPaymentEnabled) || (found.provider === "wechat_test" && env.NODE_ENV === "production")) throw new HttpError(404, "异常实收不存在。");
  const save = async (tx: Tx) => {
    const replay = await tx.abnormalReceiptReview.findUnique({ where: { requestKey: input.requestKey } });
    if (replay) {
      if (replay.receiptId !== receiptId || replay.actorId !== actorId || replay.note !== input.note || replay.evidenceRef !== input.evidenceRef) {
        throw new HttpError(409, "该核查编号已使用。");
      }
      return { id: replay.id, replayed: true };
    }
    const row = await tx.abnormalReceiptReview.create({ data: { ...input, actorId, receiptId }, select: { id: true } });
    await audit(tx, actorId, "abnormal-receipt", receiptId, "REVIEW", { reviewId: row.id });
    return row;
  };
  if (found.firstEvent.orderId) return withFulfillmentOrder(actorId, found.firstEvent.orderId, canManageFunds, save);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PaymentReceipt" WHERE id = ${receiptId} FOR UPDATE`;
    const actor = await tx.user.findUnique({ where: { id: actorId, status: "ACTIVE" }, select: { role: true } });
    if (!actor || !canManageFunds(actor.role, actorId)) throw new HttpError(403, "无权核查异常实收。");
    return save(tx);
  }, { isolationLevel: "ReadCommitted" });
}

const aggregateMoney = (rows: { amountCents: number }[]) => rows.length ? rows.reduce((total, row) => total + row.amountCents, 0) : null;

export function orderFinance(orderId: string, simulated = false) {
  return db.$transaction(async (tx) => {
    const paymentFilter = simulated ? { in: ["mock", "wechat_test"] } : { notIn: ["mock", "wechat_test"] };
    const receipt = await tx.paymentReceipt.findFirst({
      where: { firstEvent: { orderId, outcome: "VERIFIED" }, paymentId: { not: null }, provider: paymentFilter },
      select: { id: true, provider: true, amountCents: true, currencyCode: true, firstEvent: { select: { channelAmounts: true } }, feeEntries: {
        where: { simulated }, select: { kind: true, amountCents: true },
      } },
    });
    const [abnormalReceipts, spends, refunds, native] = await Promise.all([
      tx.paymentReceipt.findMany({ where: { firstEvent: { orderId, outcome: "EXCEPTION" }, paymentId: null, provider: paymentFilter },
        select: { id: true, amountCents: true, currencyCode: true } }),
      tx.procurementSpend.findMany({ where: { procurement: { orderId }, simulated },
        select: { amountCents: true, recoveries: { where: { simulated }, select: { amountCents: true } } } }),
      tx.refundTransfer.findMany({ where: { refund: { orderId }, simulated }, select: { id: true, amountCents: true, currencyCode: true, credited: true } }),
      receipt?.provider === "wechat" || receipt?.provider === "wechat_test"
        ? tx.$queryRaw<{ fee: number | null; settled: number | null; cash: number | null }[]>`
          SELECT w.fee, m.cents AS settled,
            (SELECT CASE WHEN count(DISTINCT e."channelAmounts"->>'payer_refund') = 1
              THEN min(e."channelAmounts"->>'payer_refund')::integer END
             FROM "RefundEvent" e WHERE e."refundId"=t."refundId" AND e."channelExternalRef"=t."externalRef"
               AND e.issue IS NULL AND e.outcome='SUCCEEDED') AS cash
          FROM "RefundTransfer" t JOIN "Refund" r ON r.id=t."refundId"
          LEFT JOIN "ReportWeChatRefundEvidence" w ON w.id=t.id
          LEFT JOIN "ReportMovement" m ON m.id=t.id AND m.kind='REFUND'
          WHERE r."orderId"=${orderId} AND t.credited AND t.simulated=${simulated}
        ` : Promise.resolve([]),
    ]);
    return {
      nativeRefund: native[0] ?? null,
      paymentAmounts: receipt?.firstEvent.channelAmounts ?? null,
      payment: receipt ? { id: receipt.id, amountCents: receipt.amountCents, currencyCode: receipt.currencyCode } : null,
      abnormalReceipts, actualProcurementCents: aggregateMoney(spends),
      refundedCents: aggregateMoney(refunds.filter(({ credited }) => credited)),
      abnormalRefunds: refunds.filter(({ credited }) => !credited),
      supplierRecoveredCents: aggregateMoney(spends.flatMap(({ recoveries }) => recoveries)),
      feeChargedCents: aggregateMoney(receipt?.feeEntries.filter(({ kind }) => kind === "CHARGED") ?? []),
      feeRecoveredCents: native[0]?.fee ?? aggregateMoney(receipt?.feeEntries.filter(({ kind }) => kind === "RECOVERED") ?? []),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
