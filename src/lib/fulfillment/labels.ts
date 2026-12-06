import type { DeliveryEventKind, DeliveryKind, DeliveryStatus, ProcurementAttemptStatus, ProcurementHoldReason, ProcurementStatus } from "@prisma/client";

export const procurementStatusLabels: Record<ProcurementStatus, string> = {
  PENDING: "待采购", ON_HOLD: "待核查", PROCESSING: "处理中", PURCHASED: "已采购", FAILED: "采购失败", CANCELLED: "已取消",
};
export const holdReasonLabels: Record<ProcurementHoldReason, string> = {
  FUNDS_REVIEW: "结算或可用资金待核查",
  OFFER_UNAVAILABLE: "供货或授权失效，或毛利不足", COST_INCREASED: "成本高于成交快照",
  SPEND_EXCEPTION: "已登记外部结果，暂停履约",
};
export const attemptStatusLabels: Record<ProcurementAttemptStatus, string> = {
  STARTED: "已领取", UNKNOWN: "结果未知，待核查", FAILED: "已核实失败", PURCHASED: "已确认", SPEND_EXCEPTION: "已留档，待核查",
};
export const deliveryKindLabels: Record<DeliveryKind, string> = {
  LICENSE: "授权激活", DIGITAL: "数字资料", API_CREDITS: "API 或额度开通",
  MANUAL_SERVICE: "人工服务", PHYSICAL: "实物物流", CUSTOM_PROJECT: "定制项目",
};
export const deliveryEventLabels: Record<DeliveryEventKind, string> = {
  HANDOVER: "交付", MILESTONE: "项目里程碑", SHIPPED: "已发货", SIGNED: "已签收", SUPPLEMENT: "补交付",
};
export const deliveryStatusLabels: Record<DeliveryStatus, string> = {
  PENDING: "待交付", DELIVERED: "待客户验收", ACCEPTED: "客户已验收",
};
