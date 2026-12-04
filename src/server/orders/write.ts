import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { cancelReason } from "@/lib/orders/state";
import type { CheckoutInput } from "@/lib/orders/validation";
import { assertActiveBuyer, assertCheckoutOpen, confirmationFor, confirmationMatches, loadCheckoutCandidate } from "./checkout";

async function transaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>, retryDuplicate = false) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(run, { isolationLevel: "Serializable" });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) ||
          (error.code !== "P2034" && !(retryDuplicate && error.code === "P2002"))) throw error;
      if (attempt >= 4) throw new HttpError(409, "订单正在处理，请使用同一次提交重试。");
    }
  }
}

export async function submitOrder(buyerId: string, input: CheckoutInput) {
  assertCheckoutOpen();

  return transaction(async (tx) => {
    await assertActiveBuyer(tx, buyerId);
    const existing = await tx.order.findUnique({
      where: { buyerId_requestId: { buyerId, requestId: input.requestId } },
      select: { id: true, confirmationDigest: true, item: { select: { skuId: true } } },
    });
    if (existing) {
      if (existing.item?.skuId !== input.skuId || !confirmationMatches(input.confirmation, existing.confirmationDigest)) {
        throw new HttpError(409, "提交编号已用于另一笔订单，请重新打开结账页。");
      }
      return { id: existing.id, replayed: true };
    }

    const candidate = await loadCheckoutCandidate(tx, input.skuId);
    const confirmationDigest = confirmationFor(buyerId, candidate.customer);
    if (!confirmationMatches(input.confirmation, confirmationDigest)) {
      throw new HttpError(409, "价格或条款已变化，请刷新并重新确认。");
    }
    const { customer, supply, now, expiresAt } = candidate;
    const order = await tx.order.create({
      data: {
        number: `AM-${randomUUID().replaceAll("-", "").toUpperCase()}`,
        buyerId, requestId: input.requestId, confirmationDigest,
        currency: customer.currency, totalCents: customer.unitPriceCents, createdAt: now, expiresAt,
        item: { create: { ...customer, ...supply } },
      },
      select: { id: true },
    });
    await tx.auditLog.create({ data: {
      actorId: buyerId, entity: "orders", entityId: order.id, action: "CREATE", change: { status: "OPEN" },
    } });
    return { id: order.id, replayed: false };
  }, true);
}

export async function cancelOrder(buyerId: string, id: string) {
  return transaction(async (tx) => {
    await assertActiveBuyer(tx, buyerId);
    // All future payment writers must acquire this parent lock before reading or changing payment state.
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Order" WHERE id = ${id} AND "buyerId" = ${buyerId} FOR UPDATE
    `;
    if (locked.length !== 1) throw new HttpError(404, "订单不存在。");
    const order = await tx.order.findUniqueOrThrow({
      where: { id }, select: { status: true, expiresAt: true, payments: { select: { status: true } } },
    });
    if (order.status === "CANCELLED") return { id };
    const now = new Date();
    const reason = cancelReason(order, now);
    if (!reason) throw new HttpError(409, "订单存在待核验付款、已到账或已完成，无法直接取消。");

    await tx.order.update({
      where: { id, status: "OPEN" }, data: { status: "CANCELLED", cancelledAt: now, cancelReason: reason },
      select: { id: true },
    });
    await tx.auditLog.create({ data: {
      actorId: buyerId, entity: "orders", entityId: id, action: "CANCEL", change: { status: "CANCELLED", reason },
    } });
    return { id };
  });
}
