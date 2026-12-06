import { randomUUID } from "node:crypto";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/admin/shell";
import { LedgerForm, ManualRefundForm, RefundChannelButton, RefundDecisionForm } from "@/components/aftercare/forms";
import { CatalogLoading, PreviewNote, TextLink } from "@/components/market/ui";
import { orderDate, orderMoney } from "@/components/orders/details";
import { refundLabels, refundReasonLabels } from "@/lib/aftercare/labels";
import { requireStaff } from "@/lib/auth/viewer";
import { orderReference } from "@/lib/orders/validation";
import { refundDetail } from "@/server/aftercare/read";
import { refundChannelOpen, weChatRefundCanQuery } from "@/server/aftercare/refunds";
import { canReadSupport } from "@/server/aftercare/support";
import { canOperateFulfillment } from "@/server/fulfillment/transaction";
import { channelAmounts } from "@/server/payments/wechat/protocol";
import { isWeChatProvider } from "@/server/payments/wechat/config";
import { canManageFunds } from "@/server/payments/config";

type Props = { params: Promise<{ id: string }> };
const money = (amount: number | null | undefined) => amount == null ? "未登记" : `${orderMoney(amount)} CNY`;
const events: Record<string, string> = { REQUEST: "申请退款", APPROVE: "审批通过", REJECT: "拒绝退款", WITHDRAW: "撤销申请",
  SUGGEST: "运营处理建议", EXECUTE: "登记退款意图", RETRY: "核查后重试", CHANNEL: "渠道核验", QUERY_UNKNOWN: "查询结果未知" };
const issues: Record<string, string> = { CHANNEL_MISMATCH: "退款商户不符", PAYMENT_MISMATCH: "原流水或订单不符",
  WECHAT_RETRY_LIMIT: "自动核验已达上限，请核查原退款单", WECHAT_CLOSED: "渠道退款已关闭，须人工核查", WECHAT_ABNORMAL: "渠道退款异常，须人工核查",
  AMOUNT_OR_CURRENCY_MISMATCH: "金额或币种不符", TIME_MISMATCH: "结果时间无法核对",
  DUPLICATE_TRANSFER: "渠道流水冲突", LATE_OR_EXTRA_TRANSFER: "迟到或额外实退" };

async function Detail({ params }: Props) {
  const viewer = await requireStaff(canReadSupport);
  const id = orderReference.safeParse((await params).id);
  if (!id.success) notFound();
  const refund = await refundDetail(viewer.role, id.data);
  if (!refund) notFound();
  const canFund = canManageFunds(viewer.role, viewer.id);
  const receipt = refund.paymentReceipt;
  const attempt = refund.attempts[0];
  const native = receipt && isWeChatProvider(receipt.provider);
  const channel = receipt && refundChannelOpen(receipt.provider, receipt.merchantRef);
  const conflict = refund.order.procurement?.status === "PROCESSING";
  const status = refund.status;
  const finance = refund.accounting;
  const paymentAmounts = channelAmounts.safeParse(finance?.paymentAmounts);
  const timeline = refund.internal.length ? refund.internal : refund.events.map((event) => ({
    ...event, action: null, actor: null, issue: null, evidenceRef: null, internalNote: null,
  }));

  return <AdminShell title="退款详情">
    <TextLink href="/admin/refunds">返回退款管理</TextLink>
    <div className="fulfillment-stack">
      <section className="form-panel"><h2>{refund.order.item?.productName ?? "整单退款"}</h2>
        {refund.simulated && <PreviewNote>隔离验收 · 无真实资金交易。</PreviewNote>}
        <dl className="summary-list">
          <div><dt>订单号</dt><dd>{refund.order.number}</dd></div>
          <div><dt>原有效实收对应退款</dt><dd>{money(refund.amountCents)}</dd></div>
          <div><dt>申请原因</dt><dd>{refundReasonLabels[refund.reason] ?? "其他"}</dd></div>
          <div><dt>退款状态</dt><dd>{refundLabels[status]}</dd></div>
          <div><dt>申请时间</dt><dd>{orderDate(refund.createdAt)}</dd></div>
          {attempt?.status === "UNKNOWN" && <div><dt>渠道结果</dt><dd>未知，须查原流水</dd></div>}
        </dl>
        {refund.ticketId && <TextLink href={`/admin/support/${refund.ticketId}`}>查看关联售后工单</TextLink>}
        {conflict ? <PreviewNote>采购外部结果待核查。退款申请已保留，新采购和新交付已暂停。</PreviewNote>
          : refund.procurementConflictAt && <PreviewNote>申请时存在进行中的采购，已保留核查历史。</PreviewNote>}
        {finance && !refund.simulated && !channel && <PreviewNote>正式退款渠道尚未就绪。可登记和审查申请，实退须待正式渠道核验。</PreviewNote>}
      </section>
      {canOperateFulfillment(viewer.role) && ["REQUESTED", "APPROVED", "FAILED"].includes(status) &&
        <section className="form-panel"><h2>运营处理建议</h2><RefundDecisionForm id={refund.id} action="suggest" /></section>}
      {canFund && (status === "REQUESTED" || status === "APPROVED") && <section className="form-panel"><h2>财务审批</h2>
        {status === "REQUESTED" && !conflict && refund.amountCents !== null && <RefundDecisionForm id={refund.id} action="approve" />}
        <details className="aftercare-details"><summary>登记拒绝决定</summary><RefundDecisionForm id={refund.id} action="reject" /></details>
      </section>}
      {canFund && channel && !conflict && (status === "APPROVED" || (status === "FAILED" && !native)) && <section className="form-panel"><h2>渠道退款</h2>
        <RefundChannelButton id={refund.id} requestKey={randomUUID()} simulated={refund.simulated} native={Boolean(native)} retry={status === "FAILED"} />
      </section>}
      {canFund && native && receipt && attempt && weChatRefundCanQuery(receipt.provider, receipt.merchantRef) &&
        <section className="form-panel"><h2>微信原退款核验</h2>
          <p className="field-hint">已受理与已退款分别显示。异常结果在原退款单核查，履约继续冻结。</p>
          <RefundChannelButton id={refund.id} query simulated={refund.simulated} native />
        </section>}
      {canFund && channel && !native && refund.simulated && status === "PROCESSING" && attempt && <section className="form-panel"><h2>渠道退款核验</h2>
        <RefundChannelButton id={refund.id} query simulated />
      </section>}
      {canFund && channel && !native && !refund.simulated && receipt && attempt && <section className="form-panel"><h2>正式渠道核验</h2>
        <details className="aftercare-details" open={status === "PROCESSING"}><summary>核查或补记渠道结果</summary>
          <ManualRefundForm id={refund.id} orderId={refund.order.id} requestKey={attempt.requestKey}
            merchantRef={receipt.merchantRef} originalExternalRef={receipt.externalRef} />
        </details>
      </section>}
      <section className="form-panel"><h2>处理时间线</h2>
        <ol className="fulfillment-timeline">{timeline.map((event) => <li key={event.id}>
          <strong>{event.action ? events[event.action] ?? event.action : event.status && refundLabels[event.status]}</strong>
          <p>{orderDate(event.createdAt)}{event.actor?.name ? ` · ${event.actor.name}` : ""}</p>
          {event.action === "CHANNEL" && !event.issue && event.outcome &&
            <p>{{ PENDING: "渠道已受理", SUCCEEDED: "已核验退款成功", FAILED: "渠道确认失败", UNKNOWN: "结果待核查" }[event.outcome]}</p>}
          {event.issue && <p>{issues[event.issue] ?? "待人工核验"}</p>}
          {event.evidenceRef && <p>核验凭证 {event.evidenceRef}</p>}
          {event.publicNote && <p className="aftercare-thread">{event.publicNote}</p>}
          {event.internalNote && <p className="aftercare-thread">{event.internalNote}</p>}
        </li>)}</ol>
      </section>
      {finance && <section className="form-panel"><h2>{refund.simulated ? "演示资金留档" : "实际资金留档"}</h2>
        <dl className="summary-list">
          <div><dt>成交金额</dt><dd>{money(finance.payment?.amountCents)}</dd></div>
          {native && <div><dt>用户实际支付</dt><dd>{money(paymentAmounts.data?.payer_total)}</dd></div>}
          <div><dt>异常实收</dt><dd>{finance.abnormalReceipts.length} 笔 · 独立核查</dd></div>
          <div><dt>采购支出</dt><dd>{money(finance.actualProcurementCents)}</dd></div>
          <div><dt>已核验整单退款金额</dt><dd>{money(finance.refundedCents)}</dd></div>
          {native && <><div><dt>用户现金退款</dt><dd>{money(finance.nativeRefund?.cash)}</dd></div>
            <div><dt>应结退款</dt><dd>{money(finance.nativeRefund?.settled)}</dd></div></>}
          <div><dt>供应商已追回</dt><dd>{money(finance.supplierRecoveredCents)}</dd></div>
          <div><dt>实际支付手续费</dt><dd>{money(finance.feeChargedCents)}</dd></div>
          <div><dt>已追回手续费</dt><dd>{money(finance.feeRecoveredCents)}</dd></div>
        </dl>
        {refund.transfers.length > 0 && <ol className="fulfillment-timeline">
          {refund.transfers.map((flow) => <li key={flow.id}><strong>{flow.credited ? "已核验实退" : "异常退款支出待核查"}</strong>
            <p>{flow.currencyCode === "CNY" ? money(flow.amountCents) : `${flow.amountCents} 最小单位 · ${flow.currencyCode}`} · {flow.externalRef}</p>
            <p>原支付流水 {flow.originalExternalRef} · {orderDate(flow.occurredAt)}</p></li>)}</ol>}
        {refund.spends.map((spend) => <details key={spend.id} className="aftercare-details">
          <summary>{spend.supplier.name} · 原采购支出 {money(spend.amountCents)}</summary>
          <p className="field-hint">供应商追回独立于客户退款，仅登记已实际到账的款项。</p>
          {spend.recoveries.map((item) => <p key={item.id}>{money(item.amountCents)} · {item.externalRef} · {item.evidenceRef} · {orderDate(item.receivedAt)}</p>)}
          {canFund && <LedgerForm id={spend.id} kind="recovery" simulated={refund.simulated} />}
        </details>)}
        {receipt && <details className="aftercare-details"><summary>手续费流水</summary>
          {receipt.feeEntries.map((item) => <p key={item.id}>{item.kind === "CHARGED" ? "实扣" : "追回"} · {money(item.amountCents)} · {item.externalRef}
            {" · "}{item.evidenceRef} · {orderDate(item.occurredAt)}</p>)}
          {canFund && <LedgerForm id={receipt.id} kind="fee" simulated={refund.simulated} native={Boolean(native)} />}
        </details>}
      </section>}
    </div>
  </AdminShell>;
}

export default function Page(props: Props) {
  return <Suspense fallback={<CatalogLoading detail />}><Detail {...props} /></Suspense>;
}
