import { HttpError } from "@/lib/http";
import type { ProcurementInput } from "@/lib/fulfillment/validation";
import { checkProcurementOffer } from "@/server/payments/fulfillment";
import { procurementBudget, settlementCeiling } from "./funding";
import { audit, blockFulfillment, trustedPayment, withFulfillmentOrder } from "./transaction";

export async function updateProcurement(actorId: string, orderId: string, input: ProcurementInput) {
  return withFulfillmentOrder(actorId, orderId, "staff", async (tx, order, role) => {
    const { procurement, item } = order;
    if (!procurement || !item) throw new HttpError(404, "采购任务不存在。");
    const payment = trustedPayment(order);
    const now = new Date();

    if (input.action === "claim") {
      const previous = await tx.procurementAttempt.findUnique({
        where: { procurementId_requestId: { procurementId: procurement.id, requestId: input.requestId } },
      });
      if (previous) {
        if (previous.operatorId !== actorId || previous.supplierOfferId !== input.offerId) throw new HttpError(409, "领取请求已使用。");
        return { status: procurement.status, attemptId: previous.id, replayed: true };
      }
      if (order.status !== "OPEN" || !["PENDING", "ON_HOLD", "FAILED"].includes(procurement.status) ||
        procurement.holdReason === "SPEND_EXCEPTION") throw new HttpError(409, "当前任务不可领取或重试。");
      const blocked = blockFulfillment(order);
      if (blocked) throw new HttpError(409, blocked);
      if (item.deliveryKind === "PHYSICAL" && !order.recipient) throw new HttpError(409, "客户尚未确认收货资料。");
      const checked = await checkProcurementOffer(tx, { ...item, supplierOfferId: input.offerId }, now, payment.simulated);
      if ("reason" in checked) {
        await tx.procurement.update({ where: { id: procurement.id }, data: { status: "ON_HOLD", holdReason: checked.reason } });
        await audit(tx, actorId, "procurement", procurement.id, "HOLD", { reason: checked.reason });
        return { status: "ON_HOLD" as const };
      }
      const { offer } = checked;
      const selfFulfilled = offer.selfFulfilled && item.deliveryKind !== "PHYSICAL";
      // Genuine supplier spending requires a separate, bank-verified balance and a reservation.
      const needsFunds = !payment.simulated && !selfFulfilled;
      const settlementKnown = settlementCeiling(payment) !== null;
      const budget = needsFunds && settlementKnown
        ? await procurementBudget(tx, order, offer.costCents, now, offer.validUntil) : null;
      if ((needsFunds && !budget) || !settlementKnown) {
        await tx.procurement.update({ where: { id: procurement.id }, data: { status: "ON_HOLD", holdReason: "FUNDS_REVIEW" } });
        await audit(tx, actorId, "procurement", procurement.id, "HOLD", { reason: "FUNDS_REVIEW" });
        return { status: "ON_HOLD" as const };
      }
      const attempt = await tx.procurementAttempt.create({ data: {
        procurementId: procurement.id, requestId: input.requestId, operatorId: actorId, supplierOfferId: offer.id,
        supplierId: offer.supplier.id, supplierName: offer.supplier.name, offerLabel: offer.label,
        plannedCostCents: offer.costCents, simulated: payment.simulated,
        selfFulfilled,
      }, select: { id: true } });
      if (budget) await tx.procurementReservation.create({ data: { ...budget, attemptId: attempt.id } });
      await tx.procurement.update({ where: { id: procurement.id }, data: { status: "PROCESSING", supplierOfferId: offer.id, holdReason: null } });
      await audit(tx, actorId, "procurement", procurement.id, procurement.status === "FAILED" ? "RETRY" : "CLAIM",
        { attemptId: attempt.id, supplierOfferId: offer.id, simulated: payment.simulated });
      return { status: "PROCESSING" as const, attemptId: attempt.id };
    }

    const attempt = await tx.procurementAttempt.findUnique({ where: { id: input.attemptId, procurementId: procurement.id } });
    if (!attempt) throw new HttpError(404, "采购操作不存在。");
    if (role !== "ADMIN" && attempt.operatorId !== actorId) throw new HttpError(403, "仅领取人或管理员可更新此采购操作。");
    const expenseDate = (input.action === "confirm" || input.action === "expense") && input.occurredAt ? new Date(input.occurredAt) : null;
    if (expenseDate && (attempt.selfFulfilled || expenseDate > now || expenseDate < (payment.receipt?.receivedAt ?? order.createdAt))) {
      throw new HttpError(400, "实际支出时间须介于可信收款和现在之间。");
    }
    if (input.action === "expense") {
      if (attempt.selfFulfilled || attempt.status === "STARTED" || attempt.status === "UNKNOWN") {
        throw new HttpError(409, "该操作的支出请通过原采购结果核验登记。");
      }
      const key = {
        supplierId: attempt.supplierId, externalOrderRef: input.externalOrderRef, simulated: payment.simulated,
      };
      const existing = await tx.procurementSpend.findUnique({ where: { supplierId_externalOrderRef_simulated: key } });
      if (existing) {
        if (existing.attemptId === attempt.id && existing.amountCents === input.actualCostCents && existing.evidenceRef === input.evidenceRef &&
            existing.occurredAt?.getTime() === expenseDate?.getTime()) {
          return { status: procurement.status, attemptId: attempt.id, replayed: true };
        }
        throw new HttpError(409, "该供应商外部流水已登记，请核查原记录。");
      }
      const expense = await tx.procurementSpend.create({ data: {
        ...key, procurementId: procurement.id, attemptId: attempt.id, actorId,
        amountCents: input.actualCostCents, evidenceRef: input.evidenceRef, occurredAt: expenseDate, exception: true,
      } });
      await audit(tx, actorId, "procurement", procurement.id, "RECORD_ADDITIONAL_EXPENSE", { attemptId: attempt.id, expenseId: expense.id });
      return { status: "ON_HOLD" as const, attemptId: attempt.id };
    }
    if (input.action === "unknown" && attempt.status === "UNKNOWN") {
      return { status: procurement.status, attemptId: attempt.id, replayed: true };
    }
    if (input.action === "failed" && attempt.status === "FAILED" && attempt.evidenceRef === input.evidenceRef && attempt.reason === input.reason) {
      return { status: procurement.status, attemptId: attempt.id, replayed: true };
    }
    if (input.action === "confirm" && (attempt.status === "PURCHASED" || attempt.status === "SPEND_EXCEPTION") &&
      attempt.actualCostCents === (input.actualCostCents ?? null) && attempt.externalOrderRef === (input.externalOrderRef ?? null) &&
      attempt.evidenceRef === input.evidenceRef && attempt.eta?.getTime() === new Date(input.eta).getTime()) {
      const recorded = input.externalOrderRef ? await tx.procurementSpend.findUnique({
        where: { supplierId_externalOrderRef_simulated: { supplierId: attempt.supplierId, externalOrderRef: input.externalOrderRef, simulated: payment.simulated } },
        select: { occurredAt: true },
      }) : null;
      if (recorded?.occurredAt?.getTime() !== expenseDate?.getTime()) throw new HttpError(409, "原支出时间已登记，请核对流水。");
      return { status: procurement.status, attemptId: attempt.id, replayed: true };
    }
    if (procurement.status !== "PROCESSING" || !["STARTED", "UNKNOWN"].includes(attempt.status)) {
      throw new HttpError(409, "该采购操作已结束，请核对历史记录。");
    }

    if (input.action === "unknown") {
      await tx.procurementAttempt.update({ where: { id: attempt.id }, data: { status: "UNKNOWN", reason: input.reason, reviewerId: actorId } });
      await audit(tx, actorId, "procurement", procurement.id, "OUTCOME_UNKNOWN", { attemptId: attempt.id });
      return { status: procurement.status, attemptId: attempt.id };
    }
    if (input.action === "failed") {
      await tx.procurementAttempt.update({ where: { id: attempt.id }, data: {
        status: "FAILED", reason: input.reason, evidenceRef: input.evidenceRef, endedAt: now, reviewerId: actorId,
      } });
      await tx.procurementReservation.updateMany({ where: { attemptId: attempt.id, status: "HELD" },
        data: { status: "RELEASED", closedAt: now } });
      await tx.procurement.update({ where: { id: procurement.id }, data: { status: "FAILED" } });
      await audit(tx, actorId, "procurement", procurement.id, "FAIL", { attemptId: attempt.id });
      return { status: "FAILED" as const, attemptId: attempt.id };
    }

    if (attempt.selfFulfilled ? input.actualCostCents !== undefined || input.externalOrderRef !== undefined
      : input.actualCostCents === undefined || !input.externalOrderRef) {
      throw new HttpError(400, attempt.selfFulfilled ? "自有履约仅登记履约凭证。"
        : "请提供供应商订单号、凭证引用和实际支出。");
    }
    const checked = await checkProcurementOffer(tx, { ...item, supplierOfferId: attempt.supplierOfferId }, now,
      payment.simulated, input.actualCostCents);
    const blocked = blockFulfillment(order, true) || (order.status !== "OPEN" ? "订单当前不可履约。" : null);
    const reservation = await tx.procurementReservation.findUnique({ where: { attemptId: attempt.id } });
    const fundIssue = !payment.simulated && !attempt.selfFulfilled &&
      (!reservation || reservation.status !== "HELD" || input.actualCostCents! > reservation.amountCents ||
        !expenseDate || expenseDate >= reservation.expiresAt || expenseDate < reservation.createdAt);
    const reason = blocked || (fundIssue ? "已留存实际支出，须核对资金授权或支出时点。" : null) || ("reason" in checked ? checked.reason === "COST_INCREASED" ? "成本高于成交快照。" : "供货、授权或毛利未通过复核。"
      : attempt.selfFulfilled && !checked.offer.selfFulfilled ? "自有履约授权已变更。" : null);
    // A verified external expense is retained even when ordinary fulfillment must stop.
    await tx.procurementAttempt.update({ where: { id: attempt.id }, data: {
      status: reason ? "SPEND_EXCEPTION" : "PURCHASED", actualCostCents: input.actualCostCents,
      externalOrderRef: input.externalOrderRef, evidenceRef: input.evidenceRef,
      eta: new Date(input.eta), reason, endedAt: now, reviewerId: actorId,
    } });
    if (input.actualCostCents !== undefined && input.externalOrderRef) {
      await tx.procurementSpend.create({ data: {
        procurementId: procurement.id, attemptId: attempt.id, supplierId: attempt.supplierId,
        actorId, simulated: payment.simulated, amountCents: input.actualCostCents,
        externalOrderRef: input.externalOrderRef, evidenceRef: input.evidenceRef, occurredAt: expenseDate, exception: Boolean(reason),
      } });
    }
    if (reservation?.status === "HELD" && input.actualCostCents !== undefined) {
      await tx.procurementReservation.update({ where: { attemptId: attempt.id },
        data: { status: "SPENT", spentCents: input.actualCostCents, closedAt: now } });
    }
    await tx.procurement.update({ where: { id: procurement.id }, data: {
      status: reason ? "ON_HOLD" : "PURCHASED", holdReason: reason ? "SPEND_EXCEPTION" : null,
      actualCostCents: payment.simulated ? null : input.actualCostCents,
      purchasedAt: reason ? null : now,
    } });
    await audit(tx, actorId, "procurement", procurement.id, reason ? "RECORD_EXCEPTION" : "CONFIRM", {
      attemptId: attempt.id, simulated: payment.simulated, selfFulfilled: attempt.selfFulfilled,
    });
    return { status: reason ? "ON_HOLD" as const : "PURCHASED" as const, attemptId: attempt.id };
  });
}
