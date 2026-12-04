import { randomUUID } from "node:crypto";
import type { Role, SupportStatus } from "@prisma/client";
import type { z } from "zod";
import { HttpError } from "@/lib/http";
import type { refundReason, supportAction, supportCreate } from "@/lib/aftercare/validation";
import { db } from "@/lib/db";
import { audit, canOperateFulfillment, trustedPayment, withFulfillmentOrder, type FulfillmentOrder, type Tx } from "@/server/fulfillment/transaction";

export const canReadSupport = (role: Role) => canOperateFulfillment(role) || role === "FINANCE";
export const hasProcurementConflict = (order: FulfillmentOrder) => order.procurement?.status === "PROCESSING";

async function registerRequest(tx: Tx, order: FulfillmentOrder, buyerId: string, input: z.infer<typeof supportCreate>): Promise<{ id: string; refundId?: string; replayed?: boolean }> {
  if (order.status === "CANCELLED" && input.kind === "REFUND") throw new HttpError(409, "请通过售后核查取消订单的实际到账。");
  const replay = await tx.supportTicket.findUnique({ where: { buyerId_requestKey: { buyerId, requestKey: input.requestKey } },
    select: { id: true, orderId: true, kind: true, subject: true, refund: { select: { id: true } } } });
  if (replay) {
    if (replay.orderId !== order.id || replay.kind !== input.kind || replay.subject !== input.subject) throw new HttpError(409, "该提交编号已使用。");
    return { id: replay.id, refundId: replay.refund?.id, replayed: true };
  }

  let payment: ReturnType<typeof trustedPayment> | undefined;
  if (input.kind === "REFUND") {
    payment = trustedPayment(order);
    const active = order.refunds[0];
    if (active) {
      const existing = await tx.refund.findUniqueOrThrow({ where: { id: active.id }, select: { id: true, ticketId: true } });
      if (!existing.ticketId) throw new HttpError(409, "退款申请已登记，请查询订单状态。");
      return { id: existing.ticketId, refundId: existing.id, replayed: true };
    }
  }
  const ticket = await tx.supportTicket.create({ data: {
    orderId: order.id, buyerId, requestKey: input.requestKey, kind: input.kind, subject: input.subject,
    messages: { create: { authorId: buyerId, requestKey: input.requestKey, fromBuyer: true, body: input.body } },
    events: { create: { actorId: buyerId, status: "OPEN" } },
  }, select: { id: true } });
  await audit(tx, buyerId, "support", ticket.id, "CREATE", { kind: input.kind });
  if (!payment?.receipt) return ticket;

  const refund = await tx.refund.create({ data: {
    orderId: order.id, requesterId: buyerId, ticketId: ticket.id, requestKey: input.requestKey,
    paymentReceiptId: payment.receipt.id, amountCents: payment.receipt.amountCents, currency: order.currency,
    simulated: payment.simulated, reason: input.reason!,
    procurementConflictAt: hasProcurementConflict(order) ? new Date() : null,
    events: { create: { actorId: buyerId, action: "REQUEST", status: "REQUESTED" } },
  }, select: { id: true } });
  await audit(tx, buyerId, "order", order.id, "REQUEST_REFUND_REVIEW", { refundId: refund.id });
  return { id: ticket.id, refundId: refund.id };
}

export function createSupport(buyerId: string, input: z.infer<typeof supportCreate>) {
  return withFulfillmentOrder(buyerId, input.orderId, "owner", (tx, order) => registerRequest(tx, order, buyerId, input));
}

export async function requestRefundReview(buyerId: string, orderId: string, input: { reason: z.infer<typeof refundReason>; requestKey?: string }) {
  const result = await createSupport(buyerId, {
    orderId, requestKey: input.requestKey ?? randomUUID(), kind: "REFUND", subject: "整单退款申请",
    body: "客户已提交整单退款申请。", reason: input.reason,
  });
  return { id: result.refundId!, ticketId: result.id, ...(result.replayed ? { replayed: true } : {}) };
}

export async function updateSupport(actorId: string, ticketId: string, staff: boolean, input: z.infer<typeof supportAction>) {
  const locate = await db.supportTicket.findFirst({ where: { id: ticketId, ...(staff ? {} : { buyerId: actorId }) }, select: { orderId: true } });
  if (!locate) throw new HttpError(404, "售后工单不存在。");
  return withFulfillmentOrder(actorId, locate.orderId, staff ? "staff" : "owner", async (tx, _order, role) => {
    const ticket = await tx.supportTicket.findUniqueOrThrow({ where: { id: ticketId } });
    const owner = staff && (ticket.assignedId === actorId || (role === "ADMIN" && Boolean(ticket.assignedId)));

    if (input.action === "reply") {
      const previous = await tx.supportMessage.findUnique({ where: { ticketId_requestKey: { ticketId, requestKey: input.requestKey } } });
      if (previous) {
        if (previous.authorId !== actorId || previous.fromBuyer === staff || previous.body !== input.body) throw new HttpError(409, "消息编号已使用。");
        return { id: ticket.id, replayed: true };
      }
      if (!["OPEN", "IN_PROGRESS"].includes(ticket.status) || (staff && !owner)) throw new HttpError(409, "工单当前不可回复。");
      await tx.supportMessage.create({ data: { ticketId, authorId: actorId, requestKey: input.requestKey, fromBuyer: !staff, body: input.body } });
      await tx.supportTicket.update({ where: { id: ticketId }, data: { updatedAt: new Date() } });
      await audit(tx, actorId, "support", ticketId, "REPLY");
      return { id: ticket.id };
    }

    let status: SupportStatus;
    let assignedId: string | null | undefined;
    switch (input.action) {
      case "claim":
        if (staff && ticket.status === "IN_PROGRESS" && ticket.assignedId === actorId) return { id: ticket.id, replayed: true };
        if (!staff || ticket.status !== "OPEN") throw new HttpError(409, "当前工单不可领取。");
        status = "IN_PROGRESS"; assignedId = actorId;
        break;
      case "resolve":
        if (!owner || ticket.status !== "IN_PROGRESS") throw new HttpError(409, "工单当前不可标为已解决。");
        status = "RESOLVED";
        break;
      case "close":
        if (!owner || !["IN_PROGRESS", "RESOLVED"].includes(ticket.status)) throw new HttpError(409, "当前工单不可关闭。");
        status = "CLOSED";
        break;
      case "reopen":
        if (staff || ticket.status !== "RESOLVED") throw new HttpError(409, "仅工单客户可重新打开已解决工单。");
        status = "OPEN"; assignedId = null;
        break;
    }
    await tx.supportTicket.update({ where: { id: ticketId }, data: { status, assignedId,
      events: { create: { actorId, status } } } });
    await audit(tx, actorId, "support", ticketId, input.action.toUpperCase(), { status });
    return { id: ticket.id };
  });
}
