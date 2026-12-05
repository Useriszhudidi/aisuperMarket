import type { Prisma } from "@prisma/client";
import { cancelReason } from "@/lib/orders/state";

export const cancellationSelect = {
  status: true, expiresAt: true, payments: { select: { status: true } },
  paymentExceptions: { where: { resolvedAt: null }, select: { id: true } },
} satisfies Prisma.OrderSelect;

export async function cancelLockedOrder(tx: Prisma.TransactionClient, id: string, actorId: string | null, now: Date) {
  const order = await tx.order.findUniqueOrThrow({ where: { id }, select: cancellationSelect });
  if (order.status === "CANCELLED") return true;
  const reason = cancelReason(order, now);
  if (!reason) return false;
  await tx.order.update({
    where: { id, status: "OPEN" }, data: { status: "CANCELLED", cancelledAt: now, cancelReason: reason },
  });
  if (actorId) await tx.auditLog.create({ data: {
    actorId, entity: "orders", entityId: id, action: "CANCEL", change: { status: "CANCELLED", reason },
  } });
  return true;
}
