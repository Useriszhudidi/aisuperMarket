export const workLabels = {
  paymentIssues: "异常支付流水", procurementReview: "待核查采购", unknownProcurement: "采购结果未知",
  lateDelivery: "超期交付", newDemand: "待跟进需求", prepareQuote: "待制定报价", dueQuote: "七天内到期报价",
  awaitingQuotePayment: "已接受报价待付款", pendingProcurement: "已付款待采购", pendingDelivery: "待交付订单",
  openSupport: "待处理售后", refundApproval: "待审批退款", refundVerification: "待执行或核验退款",
  pendingPayment: "待核验支付", unboundLeads: "未关联账号的线索",
} as const;

export type Work = keyof typeof workLabels;
export function workFilter(query: { work?: unknown; scope?: unknown }) {
  const work = typeof query.work === "string" && Object.hasOwn(workLabels, query.work) ? query.work as Work : undefined;
  const scope = query.scope === "LIVE" || query.scope === "DEMO" || query.scope === "ALL" ? query.scope : undefined;
  return { work, scope };
}

export function retainedWork(query: { work?: unknown; scope?: unknown }) {
  const { work, scope } = workFilter(query);
  return { ...(work ? { work } : {}), ...(scope ? { scope } : {}) };
}
