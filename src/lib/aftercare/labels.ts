import type { RefundStatus, SupportStatus, SupportType } from "@prisma/client";

export const supportLabels: Record<SupportType, string> = {
  USAGE: "使用问题", NOT_DELIVERED: "未交付", QUALITY: "商品质量", REFUND: "退款申请", OTHER: "其他",
};
export const ticketLabels: Record<SupportStatus, string> = {
  OPEN: "待受理", IN_PROGRESS: "处理中", RESOLVED: "已解决", CLOSED: "已关闭",
};
export const refundLabels: Record<RefundStatus, string> = {
  REQUESTED: "待审批", APPROVED: "已批准，待渠道处理", REJECTED: "已拒绝",
  PROCESSING: "退款处理中", SUCCEEDED: "已退款", FAILED: "渠道确认失败，待复核", WITHDRAWN: "已撤销",
};
export const refundReasonLabels: Record<string, string> = { NOT_DELIVERED: "未交付", QUALITY: "交付质量", OTHER: "其他" };
