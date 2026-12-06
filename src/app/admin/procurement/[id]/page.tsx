import { PurchaseFundingForm } from "@/components/fulfillment/funding";
import { canManageFunds } from "@/server/payments/config";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { AdditionalExpenseForm, ClaimForm, ProcurementResultForms, ProtectedAccess } from "@/components/fulfillment/forms";
import { CatalogLoading, PreviewNote, TextLink } from "@/components/market/ui";
import { yuan } from "@/lib/reporting/period";
import { orderDate, orderMoney } from "@/components/orders/details";
import { requireStaff } from "@/lib/auth/viewer";
import { attemptStatusLabels, holdReasonLabels, procurementStatusLabels } from "@/lib/fulfillment/labels";
import { orderReference } from "@/lib/orders/validation";
import { procurementDetail } from "@/server/fulfillment/read";
import { canOperateFulfillment } from "@/server/fulfillment/transaction";

const actions: Record<string, string> = {
  CLAIM: "领取采购", RETRY: "受控重试", HOLD: "暂停采购", OUTCOME_UNKNOWN: "结果未知",
  FAIL: "核实失败", RECORD_ADDITIONAL_EXPENSE: "补登记异常支出", RECORD_EXCEPTION: "记录异常支出或履约结果", CONFIRM: "确认采购或自有履约",
};
type Props = { params: Promise<{ id: string }> };

async function Task({ params }: Props) {
  const viewer = await requireStaff();
  const id = orderReference.safeParse((await params).id);
  if (!id.success) notFound();
  const task = await procurementDetail(id.data);
  if (!task?.order.item) notFound();
  const current = task.attempts[0];
  const writable = canOperateFulfillment(viewer.role);
  const owner = writable && (viewer.role === "ADMIN" || current?.operatorId === viewer.id);
  const active = task.status === "PROCESSING" && current && ["STARTED", "UNKNOWN"].includes(current.status);
  const physical = task.order.item.deliveryKind === "PHYSICAL";
  const simulated = ["mock","wechat_test"].includes(task.payment.provider);
  const funds = task.order.funds[0];
  const canFund = canManageFunds(viewer.role, viewer.id);
  const frozen = task.order.refunds.length > 0;
  const expenseReview = task.spends.some(({ exception }) => exception);
  const totalExpense = task.spends.filter(({ simulated }) => !simulated).reduce((total, spend) => total + spend.amountCents, 0);
  const canClaim = writable && ["PENDING", "ON_HOLD", "FAILED"].includes(task.status) && task.holdReason !== "SPEND_EXCEPTION" &&
    !frozen && !expenseReview && (!physical || task.order.recipient) && task.offers.length > 0;

  return <AdminShell title="采购详情">
    <TextLink href="/admin/procurement">返回采购任务</TextLink>
    <div className="fulfillment-stack">
      <section className="form-panel">
        <h2>{task.order.item.productName} · {task.order.item.skuName}</h2>
        {simulated && <PreviewNote>隔离验收 · 无真实资金交易。</PreviewNote>}
        <dl className="summary-list">
          <div><dt>订单号</dt><dd><Link className="text-link" href={`/admin/orders?id=${task.order.id}`}>{task.order.number}</Link></dd></div>
          <div><dt>采购状态</dt><dd>{current?.status === "UNKNOWN" ? attemptStatusLabels.UNKNOWN : procurementStatusLabels[task.status]}</dd></div>
          <div><dt>成交快照成本上限</dt><dd>{orderMoney(task.order.item.estimatedCostCents)}</dd></div>
          <div><dt>已登记实际支出</dt><dd>{task.spends.some(({ simulated }) => !simulated) ? orderMoney(totalExpense) : "—"}</dd></div>
          {task.holdReason && <div><dt>核查原因</dt><dd>{holdReasonLabels[task.holdReason]}</dd></div>}
          {physical && <div><dt>收货资料</dt><dd>{task.order.recipient ? "客户已确认" : "待客户确认"}</dd></div>}
        </dl>
        {expenseReview && <PreviewNote>存在待核查支出，暂停新采购和交付。</PreviewNote>}
        {frozen && <PreviewNote>已有退款诉求，暂停新采购和交付。已开始的采购仍须核查外部结果。</PreviewNote>}
        {current?.status === "UNKNOWN" && <PreviewNote>请核查原供应商操作；结果未确认前无法重新领取。</PreviewNote>}
        {physical && owner && !frozen && !expenseReview && (current?.status === "STARTED" || current?.status === "PURCHASED") &&
          <ProtectedAccess id={task.order.id} mode="recipient" />}
        {task.status === "PURCHASED" && writable && <TextLink href={`/admin/deliveries/${task.order.id}`}>进入商品交付</TextLink>}
      </section>
      <section className="form-panel">
        <h2>采购资金控制</h2>
        {simulated ? <PreviewNote>隔离资金仅供验收，正式采购额度为零。</PreviewNote> :
          <dl className="summary-list">
            <div><dt>渠道结算</dt><dd>{funds ? orderMoney(funds.settledCents) : task.channelSettledCents === null ? "待结算核验" : yuan(task.channelSettledCents)}</dd></div>
            <div><dt>银行核验可用资金</dt><dd>{funds ? orderMoney(funds.confirmedCents) : "待确认"}</dd></div>
            <div><dt>退款储备</dt><dd>{funds ? orderMoney(funds.refundReserveCents) : "待核验"}</dd></div>
            <div><dt>采购预留</dt><dd>{current?.reservation ? `${orderMoney(current.reservation.amountCents)} · ${{ HELD: "已预留", SPENT: "转为支出", RELEASED: "已释放" }[current.reservation.status] ?? "待核查"}` : "暂无预留"}</dd></div>
            {funds && <div><dt>授权有效至</dt><dd>{orderDate(funds.expiresAt)}</dd></div>}
          </dl>}
        {!simulated && canFund && !frozen && task.order.status === "OPEN" && ["PENDING","ON_HOLD","FAILED"].includes(task.status) &&
          <details><summary>依据真实银行记录确认可用资金</summary><PurchaseFundingForm id={task.order.id} /></details>}
      </section>
      {canClaim && <section className="form-panel"><h2>{task.status === "FAILED" ? "受控重试" : "核查与领取"}</h2>
        <ClaimForm id={task.order.id} requestId={randomUUID()} current={task.supplierOfferId} retry={task.status === "FAILED"}
          offers={task.offers.map((offer) => ({ id: offer.id, label: `${offer.supplier.name} · ${offer.label}${offer.costCents === null ? "" : ` · ${orderMoney(offer.costCents)}`}` }))} />
      </section>}
      {active && owner && <ProcurementResultForms id={task.order.id} attemptId={current.id} unknown={current.status === "UNKNOWN"}
        selfFulfilled={current.selfFulfilled} simulated={current.simulated} />}
      <section className="form-panel">
        <h2>采购尝试</h2>
        {task.attempts.length ? <ol className="fulfillment-timeline">
          {task.attempts.map((attempt) => <li key={attempt.id}>
            <strong>{attempt.supplierName} · {attempt.offerLabel}</strong>
            <p>{attemptStatusLabels[attempt.status]} · {attempt.operator.name} · {orderDate(attempt.createdAt)}</p>
            <p>计划成本 {orderMoney(attempt.plannedCostCents)}
              {attempt.actualCostCents !== null && ` · ${attempt.simulated ? "模拟支出" : "实际支出"} ${orderMoney(attempt.actualCostCents)}`}
              {attempt.selfFulfilled && " · 自有履约"}</p>
            {attempt.endedAt && <p>{attempt.reviewer?.name} · {orderDate(attempt.endedAt)}</p>}
            {attempt.externalOrderRef && <p>外部订单号 {attempt.externalOrderRef}</p>}
            {attempt.evidenceRef && <p>凭证引用 {attempt.evidenceRef}</p>}
            {attempt.eta && <p>预计交付 {orderDate(attempt.eta)}</p>}
            {attempt.reason && <p>{attempt.reason}</p>}
            {writable && (viewer.role === "ADMIN" || attempt.operatorId === viewer.id) &&
              !attempt.selfFulfilled && !["STARTED","UNKNOWN"].includes(attempt.status) &&
              <AdditionalExpenseForm id={task.order.id} attemptId={attempt.id} simulated={attempt.simulated} />}
          </li>)}
        </ol> : <p className="field-hint">尚未领取。</p>}
      </section>
      {task.spends.length > 0 && <section className="form-panel"><h2>支出流水</h2><ol className="fulfillment-timeline">
        {task.spends.map((spend) => <li key={spend.id}>
          <strong>{spend.simulated ? "模拟支出" : "实际支出"} {orderMoney(spend.amountCents)}{spend.exception ? " · 待核查" : ""}</strong>
          <p>{spend.externalOrderRef} · 凭证 {spend.evidenceRef}</p>
          <p>实际支出时间 {spend.occurredAt ? orderDate(spend.occurredAt) : "待核查"}</p>
          <p>{spend.actor.name} · 登记于 {orderDate(spend.createdAt)}</p>
        </li>)}
      </ol></section>}
      <section className="form-panel"><h2>操作时间线</h2>
        <ol className="fulfillment-timeline"><li>任务创建 · {orderDate(task.createdAt)}</li>
          {task.history.map((entry) => <li key={entry.id}>{actions[entry.action] ?? entry.action} · {entry.actor.name} · {orderDate(entry.createdAt)}</li>)}</ol>
      </section>
    </div>
  </AdminShell>;
}

export default function Page(props: Props) {
  return <Suspense fallback={<CatalogLoading detail />}><Task {...props} /></Suspense>;
}
