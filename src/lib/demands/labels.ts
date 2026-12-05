import type { DemandSource, DemandStatus, QuoteStatus } from "@prisma/client";

export const demandSources: Record<DemandSource, string> = {
  GUIDE: "导购无匹配", PERSONAL: "个人定制", ENTERPRISE: "企业定制", MANUAL: "人工录入", INQUIRY: "商品询价",
};
export const demandStatuses: Record<DemandStatus, string> = {
  NEW: "待跟进", IN_PROGRESS: "处理中", MATCHED: "已匹配方案", QUOTED: "已报价", CONVERTED: "已成交", CLOSED: "已关闭",
};
export const quoteStatuses: Record<QuoteStatus, string> = {
  DRAFT: "草稿", SENT: "已发送", ACCEPTED: "已接受", REJECTED: "已拒绝", EXPIRED: "已过期", WITHDRAWN: "已撤回",
};
export const demandEvents: Record<string, string> = {
  CREATED: "已提交需求", CLAIMED: "运营已领取", SUPPLEMENTED: "客户补充", FOLLOWUP: "内部跟进",
  LINKED: "已关联客户", CONFIRMED: "客户已确认线索", MATCHED: "已匹配供货方案", DRAFT: "已创建报价草稿",
  SENT: "已发送报价", ACCEPTED: "客户已接受报价并生成订单", REJECTED: "客户已拒绝报价", WITHDRAWN: "报价已撤回",
  CLOSED: "需求已关闭",
};
