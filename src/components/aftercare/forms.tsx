"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import type { SupportType } from "@prisma/client";
import { supportLabels } from "@/lib/aftercare/labels";
import { useHydrated } from "@/components/market/hydration";

type Payload = Record<string, unknown>;
const pick = (form: FormData, key: string) => String(form.get(key) ?? "").trim() || undefined;
const admin = (id: string, action: string) => `/api/admin/aftercare/${id}/${action}`;
const support = (id: string, action: string) => `/api/support/${id}/${action}`;

function Form({ endpoint, label, children, input, openTicket = false }: {
  endpoint: string; label: string; children?: ReactNode; input: (form: FormData) => Payload; openTicket?: boolean;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const running = useRef(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    const payload = input(new FormData(event.currentTarget));
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const result = await response.json() as { id?: string; error?: string };
      if (response.ok) {
        if (openTicket && result.id) router.push(`/account/support/${encodeURIComponent(result.id)}`);
        else window.location.reload();
        return;
      }
      setError(result.error ?? "操作未完成。");
    } catch { setError("结果暂未确认，请查询当前状态。"); }
    running.current = false;
    setBusy(false);
  }
  return <form onSubmit={submit} className="aftercare-form">
    {children}
    {error && <p className="field-error" role="alert">{error}</p>}
    <button type="submit" className="button button-primary" disabled={!hydrated || busy}>{busy ? "处理中…" : label}</button>
  </form>;
}

export function CreateTicketForm({ requestKey, orders, selected, initialKind }: {
  requestKey: string; orders: { id: string; display: string }[]; selected?: string; initialKind?: SupportType;
}) {
  const [kind, setKind] = useState<SupportType>(initialKind ?? "USAGE");
  return <Form endpoint={support("new", "create")} label="提交售后工单" openTicket
    input={(form) => ({ kind, requestKey, orderId: pick(form, "orderId"), subject: pick(form, "subject"), body: pick(form, "body"), reason: pick(form, "reason") })}>
    <div className="admin-field-grid">
      <label className="field"><span>关联订单</span><select name="orderId" defaultValue={selected ?? ""} required>
        <option value="">请选择订单</option>
        {orders.map((order) => <option key={order.id} value={order.id}>{order.display}</option>)}
      </select></label>
      <label className="field"><span>售后类型</span><select value={kind} onChange={(event) => setKind(event.target.value as SupportType)}>
        {Object.entries(supportLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
    </div>
    {kind === "REFUND" && <>
      <label className="field"><span>退款原因</span><select name="reason"><option value="NOT_DELIVERED">未交付</option>
        <option value="QUALITY">商品或交付质量</option><option value="OTHER">其他</option></select></label>
      <p className="field-hint">系统按原有效实收核算整单退款。异常付款及部分退款请通过售后人工核查。</p>
    </>}
    <label className="field"><span>工单标题</span><input name="subject" minLength={2} maxLength={100} required /></label>
    <label className="field"><span>问题说明</span><textarea name="body" minLength={2} maxLength={2000} required /></label>
  </Form>;
}

export function TicketActionForm({ id, action, label, staff }: {
  id: string; action: "claim" | "reopen" | "resolve" | "close"; label: string; staff?: boolean;
}) {
  return <Form endpoint={staff ? admin(id, "support") : support(id, "action")} label={label} input={() => ({ action })} />;
}

export function TicketReplyForm({ id, requestKey, staff }: { id: string; requestKey: string; staff: boolean }) {
  return <Form endpoint={staff ? admin(id, "support") : support(id, "action")} label={staff ? "回复客户" : "发送补充消息"}
    input={(form) => ({ action: "reply", body: pick(form, "body"), requestKey })}>
    <label className="field"><span>{staff ? "客户可见回复" : "补充消息"}</span><textarea name="body" minLength={2} maxLength={2000} required /></label>
  </Form>;
}

export function WithdrawRefundForm({ id }: { id: string }) {
  return <Form endpoint={support(id, "withdraw")} label="撤销退款申请" input={() => ({})}>
    <label className="admin-check-row"><input type="checkbox" required /><span>我确认撤销尚未进入渠道的退款申请</span></label>
  </Form>;
}

export function RefundDecisionForm({ id, action }: { id: string; action: "approve" | "reject" | "suggest" }) {
  const label = { approve: "批准整单退款", reject: "拒绝退款", suggest: "保存内部处理建议" }[action];
  return <Form endpoint={admin(id, "refund")} label={label} input={(form) => ({ action, note: pick(form, "note") })}>
    <label className="field"><span>{action === "reject" ? "拒绝原因（客户可见）" : action === "approve" ? "审批依据（内部）" : "处理建议（内部）"}</span>
      <textarea name="note" minLength={2} maxLength={600} required /></label>
    {action === "reject" && <p className="field-hint">请说明适用的退款判断依据。供应商未退回成本不能单独作为拒绝依据。</p>}
  </Form>;
}

export function RefundChannelButton({ id, requestKey, query, simulated, retry, native }: {
  id: string; requestKey?: string; query?: boolean; simulated: boolean; retry?: boolean; native?: boolean;
}) {
  const label = native ? query ? "查询原微信退款" : "提交已批准的微信退款" : query ? "查询模拟渠道结果" : retry ? "核验后重试退款" : simulated ? "执行模拟退款" : "登记正式退款意图";
  return <Form endpoint={admin(id, "refund")} label={label} input={() => query ? { action: "query" } : { action: "execute", requestKey }} />;
}

function ChannelReference({ name, label, value }: { name: string; label: string; value?: string }) {
  return <label className="field"><span>{label}</span><input name={name} defaultValue={value} required maxLength={120} /></label>;
}

function ChannelTime({ label }: { label: string }) {
  return <label className="field"><span>{label}</span><input name="occurredAt" required maxLength={40} placeholder="2026-12-05T15:30:00+08:00" /></label>;
}

function ChannelAmount() {
  return <label className="field"><span>实际金额（渠道最小货币单位）</span><input name="amountCents" type="number" min="1" max="2147483647" required /></label>;
}

export function ManualRefundForm({ id, requestKey, orderId, merchantRef, originalExternalRef }: {
  id: string; requestKey: string; orderId: string; merchantRef: string; originalExternalRef: string;
}) {
  return <Form endpoint={admin(id, "refund")} label="核验正式渠道退款"
    input={(form) => ({ action: "verify", attested: form.has("attested"), evidenceRef: pick(form, "evidenceRef"),
      observation: { requestKey, orderId, merchantRef: pick(form, "merchantRef"), originalExternalRef: pick(form, "originalExternalRef"),
        externalRef: pick(form, "externalRef"), amountCents: Number(pick(form, "amountCents")),
        currencyCode: pick(form, "currencyCode"), status: pick(form, "status"), occurredAt: pick(form, "occurredAt") } })}>
    <div className="admin-field-grid">
      <ChannelReference name="merchantRef" label="正式渠道商户标识" value={merchantRef} />
      <ChannelReference name="originalExternalRef" label="原支付流水" value={originalExternalRef} />
      <ChannelReference name="externalRef" label="渠道退款流水或查询编号" />
      <ChannelReference name="evidenceRef" label="正式渠道账单引用" />
      <ChannelAmount />
      <label className="field"><span>币种</span><input name="currencyCode" defaultValue="CNY" minLength={3} maxLength={3} required /></label>
      <label className="field"><span>渠道结果</span><select name="status">
        <option value="UNKNOWN">未知</option><option value="PENDING">处理中</option>
        <option value="FAILED">确认失败</option><option value="SUCCEEDED">确认已实退</option>
      </select></label>
      <ChannelTime label="渠道结果时间（含时区）" />
    </div>
    <label className="admin-check-row"><input type="checkbox" name="attested" required /><span>已从正式渠道核对原流水、商户、退款金额及实际结果</span></label>
  </Form>;
}

export function LedgerForm({ id, kind, simulated, native }: { id: string; kind: "recovery" | "fee"; simulated: boolean; native?: boolean }) {
  return <Form endpoint={admin(id, kind)} label={kind === "recovery" ? "登记已到账追回款" : "登记已确认手续费"}
    input={(form) => ({ externalRef: pick(form, "externalRef"), evidenceRef: pick(form, "evidenceRef"),
      kind: pick(form, "kind"), occurredAt: pick(form, "occurredAt"), amountCents: Number(pick(form, "amountCents")), attested: form.has("attested") })}>
    <div className="admin-field-grid">
      {kind === "fee" && <label className="field"><span>手续费类型</span><select name="kind">
        <option value="CHARGED">实际扣收</option>{!native && <option value="RECOVERED">实际追回</option>}</select></label>}
      <ChannelReference name="externalRef" label="唯一渠道流水" />
      <ChannelReference name="evidenceRef" label="实际到账或渠道扣款凭证" />
      <ChannelAmount /><ChannelTime label="实际发生时间（含时区）" />
    </div>
    <label className="admin-check-row"><input type="checkbox" name="attested" required />
      <span>{simulated ? "仅登记开发演示流水" : "已核实实际渠道流水及金额"}</span></label>
  </Form>;
}

export function AbnormalReviewForm({ id, requestKey }: { id: string; requestKey: string }) {
  return <Form endpoint={admin(id, "exception")} label="保存异常款核查记录"
    input={(form) => ({ requestKey, evidenceRef: pick(form, "evidenceRef"), note: pick(form, "note") })}>
    <ChannelReference name="evidenceRef" label="核查依据引用" />
    <label className="field"><span>内部核查记录</span><textarea name="note" maxLength={600} minLength={2} required /></label>
  </Form>;
}


export function BillReviewForm({ id }: { id: string }) {
  return <Form endpoint={admin(id, "bill-review")} label="保存核查记录" input={(form) => ({ note: pick(form, "note") })}>
    <label className="field"><span>核查依据与结果</span><textarea name="note" minLength={2} maxLength={500} required /></label>
  </Form>;
}
