import type { OrderStatus, PaymentStatus } from "@prisma/client";

export const orderStates = ["AWAITING_PAYMENT", "PAYMENT_PENDING", "PAID", "EXPIRED", "CANCELLED", "COMPLETED"] as const;
export type OrderState = (typeof orderStates)[number];
export const orderStateLabels: Record<OrderState, string> = {
  AWAITING_PAYMENT: "待付款", PAYMENT_PENDING: "待核验", PAID: "已到账",
  EXPIRED: "已过期", CANCELLED: "已取消", COMPLETED: "已完成",
};

type OrderStateInput = {
  status: OrderStatus; expiresAt: Date;
  payments: readonly { status: PaymentStatus }[];
};

export function orderState(order: OrderStateInput, now: Date): OrderState {
  if (order.status === "CANCELLED" || order.status === "COMPLETED") return order.status;
  if (order.payments.some(({ status }) => status === "SUCCEEDED")) return "PAID";
  if (order.payments.some(({ status }) => status === "PENDING")) return "PAYMENT_PENDING";
  return order.expiresAt <= now ? "EXPIRED" : "AWAITING_PAYMENT";
}

export function cancelReason(order: OrderStateInput, now: Date) {
  const state = orderState(order, now);
  if (state === "EXPIRED") return "EXPIRED" as const;
  if (state === "AWAITING_PAYMENT") return "CUSTOMER" as const;
  return null;
}
