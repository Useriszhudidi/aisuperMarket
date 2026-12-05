import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";
import type { CheckoutInput } from "@/lib/orders/validation";
import { lockOrder } from "./lock";
import { cancelLockedOrder } from "./cancel";
import { reconcileWeChatOrder } from "@/server/payments/wechat/lifecycle";
import { assertActiveBuyer, assertCheckoutOpen, confirmationFor, confirmationMatches, loadCheckoutCandidate, type CheckoutCandidate } from "./checkout";

async function transaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>, retryDuplicate = false, isolationLevel: Prisma.TransactionIsolationLevel = "Serializable") {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(run, { isolationLevel });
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
      select: { id: true, confirmationDigest: true, quoteVersionId: true, item: { select: { skuId: true } } },
    });
    if (existing) {
      if (existing.quoteVersionId) throw new HttpError(404, "规格不存在。");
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
    const order = await createOrderFromSnapshot(tx, buyerId, input.requestId, confirmationDigest, candidate);
    return { id: order.id, replayed: false };
  }, true);
}

type OrderSnapshot = Pick<CheckoutCandidate, "now" | "expiresAt" | "supply"> & {
  customer: CheckoutCandidate["customer"] & { acceptanceCriteria?: string };
};

export async function createOrderFromSnapshot(tx: Prisma.TransactionClient, buyerId: string, requestId: string,
  confirmationDigest: string, snapshot: OrderSnapshot, quoteVersionId?: string) {
  const { customer, supply, now, expiresAt } = snapshot;
  const order = await tx.order.create({
    data: {
      number: `AM-${randomUUID().replaceAll("-", "").toUpperCase()}`,
      buyerId, requestId, confirmationDigest, quoteVersionId,
      currency: customer.currency, totalCents: customer.unitPriceCents, createdAt: now, expiresAt,
      item: { create: { ...customer, ...supply } },
    },
    select: { id: true },
  });
  await tx.auditLog.create({ data: {
    actorId: buyerId, entity: "orders", entityId: order.id, action: "CREATE", change: { status: "OPEN", ...(quoteVersionId ? { quoteVersionId } : {}) },
  } });
  return order;
}

export async function cancelOrder(buyerId: string, id: string) {
  const pending = await transaction(async (tx) => {
    if (!await lockOrder(tx, id, buyerId)) throw new HttpError(404, "订单不存在。");
    await assertActiveBuyer(tx, buyerId);
    const intent = await tx.weChatPaymentIntent.findUnique({ where: { orderId: id }, select: {
      status: true, cancelRequestedAt: true, order: { select: { status: true } },
    } });
    const now = new Date();
    if (intent && intent.order.status === "OPEN" && !["CAPTURED", "CLOSED"].includes(intent.status)) {
      if (!intent.cancelRequestedAt) {
        await tx.weChatPaymentIntent.update({ where: { orderId: id }, data: {
          cancelRequestedAt: now, nextAttemptAt: now, codeUrl: null,
        } });
        await tx.auditLog.create({ data: {
          actorId: buyerId, entity: "orders", entityId: id, action: "REQUEST_WECHAT_CLOSE", change: { channel: "wechat" },
        } });
      }
      return true;
    }
    if (!await cancelLockedOrder(tx, id, buyerId, now)) {
      throw new HttpError(409, "订单有待核验款项、支付异常或已完成状态，无法直接取消。");
    }
    return false;
  }, false, "ReadCommitted");
  if (!pending) return { id };

  await reconcileWeChatOrder(id, { kind: "check", buyerId });
  const order = await db.order.findUniqueOrThrow({ where: { id }, select: { status: true } });
  return order.status === "CANCELLED" ? { id } : { id, pending: true };
}
