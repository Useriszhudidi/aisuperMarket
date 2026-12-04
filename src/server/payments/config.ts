import type { Role } from "@prisma/client";
import { env } from "@/lib/env";

export const mockPaymentEnabled = env.NODE_ENV !== "production" && env.PAYMENT_PROVIDER === "mock";
export const mockMerchant = "local-development";
export const manualChannel = env.PAYMENT_PROVIDER === "manual" ? {
  merchantRef: env.MANUAL_PAYMENT_MERCHANT!,
  entity: env.MANUAL_PAYMENT_ENTITY!,
  destination: env.MANUAL_PAYMENT_DESTINATION!,
  channel: env.MANUAL_PAYMENT_CHANNEL!,
  approvalRef: env.MANUAL_PAYMENT_APPROVAL_REF!,
} : null;

const authorizedAdmins = new Set((env.MANUAL_PAYMENT_ADMIN_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean));
export const canViewPayments = (role: Role) => role === "FINANCE" || role === "ADMIN";
export const canManageFunds = (role: Role, id: string) => role === "FINANCE" || (role === "ADMIN" && authorizedAdmins.has(id));
export const canVerifyManual = (role: Role, id: string) => manualChannel !== null && canManageFunds(role, id);
export const manualRefundEnabled = manualChannel !== null && Boolean(env.MANUAL_REFUND_APPROVAL_REF);

export const manualChannelLabels = {
  CORPORATE_BANK_TRANSFER: "对公银行转账",
  APPROVED_MERCHANT: "正式商户收款",
};
