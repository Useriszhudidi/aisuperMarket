"use client";

import type { DeliveryEventKind, DeliveryKind } from "@prisma/client";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useHydrated } from "@/components/market/hydration";
import { deliveryEventLabels } from "@/lib/fulfillment/labels";

type Fields = Record<string, unknown>;
const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim() || undefined;
const url = (staff: boolean, id: string, operation: string) => staff ? `/api/admin/fulfillment/${id}/${operation}` : `/api/orders/${id}/fulfillment/${operation}`;

function ActionForm({ endpoint, label, values, children, success = "已记录。" }: {
  endpoint: string; label: string; values: (data: FormData) => Fields; children?: ReactNode; success?: string;
}) {
  const hydrated = useHydrated();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean }>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    const element = event.currentTarget;
    const data = values(new FormData(element));
    running.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      const result = await response.json() as { error?: string; status?: string };
      if (!response.ok) setFeedback({ message: result.error ?? "操作未完成。", error: true });
      else {
        setFeedback({ message: result.status === "ON_HOLD" ? "任务已暂停，待核查。" : success, error: false });
        for (const field of element.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-protected-input]")) field.value = "";
        window.location.reload();
      }
    } catch { setFeedback({ message: "结果尚未确认，请先查询当前状态。", error: true }); }
    finally { running.current = false; setBusy(false); }
  }
  return <form className="admin-edit fulfillment-form" onSubmit={submit}>
    {children}
    {feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "field-error" : "field-hint"}>{feedback.message}</p>}
    <div className="order-actions"><button type="submit" className="button button-primary" disabled={!hydrated || busy}>
      {busy ? "处理中…" : label}</button></div>
  </form>;
}

const DateField = ({ name, label, required }: { name: string; label: string; required?: boolean }) =>
  <label className="field"><span>{label}</span><input name={name} required={required} placeholder="2026-12-05T10:00:00+08:00" maxLength={40} /></label>;

export function ClaimForm({ id, requestId, current, offers, retry }: {
  id: string; requestId: string; current: string; offers: { id: string; label: string }[]; retry: boolean;
}) {
  return <ActionForm endpoint={url(true, id, "procurement")} label={retry ? "核查后重新领取" : "领取采购任务"}
    values={(form) => ({ action: "claim", requestId, offerId: text(form, "offerId") })}>
    <label className="field"><span>采购供货方案</span><select name="offerId" defaultValue={current} required>
      {offers.map((offer) => <option key={offer.id} value={offer.id}>{offer.label}</option>)}
    </select></label>
    <p className="field-hint">领取时复核授权、有效期及成本上限，并生成一条采购操作记录。</p>
  </ActionForm>;
}

export function ProcurementResultForms({ id, attemptId, unknown, selfFulfilled, simulated }: {
  id: string; attemptId: string; unknown: boolean; selfFulfilled: boolean; simulated: boolean;
}) {
  const endpoint = url(true, id, "procurement");
  return <div className="fulfillment-stack">
    <details className="form-panel" open><summary>{selfFulfilled ? "登记自有履约" : simulated ? "记录模拟采购" : "登记实际采购"}</summary>
      <ActionForm endpoint={endpoint} label={selfFulfilled ? "确认自有履约" : simulated ? "确认模拟采购" : "确认采购结果"} values={(form) => ({
        action: "confirm", attemptId, externalOrderRef: text(form, "externalOrderRef"), evidenceRef: text(form, "evidenceRef"),
        actualCostCents: selfFulfilled ? undefined : Number(text(form, "actualCostCents")), eta: text(form, "eta"), attested: form.has("attested"),
      })}>
        <div className="admin-field-grid">
          {!selfFulfilled && <>
            <label className="field"><span>供应商订单号</span><input name="externalOrderRef" maxLength={120} required /></label>
            <label className="field"><span>{simulated ? "模拟支出（人民币分）" : "实际支出（人民币分）"}</span>
              <input name="actualCostCents" type="number" min="0" max="2147483647" step="1" required /></label>
          </>}
          <label className="field"><span>凭证引用</span><input name="evidenceRef" maxLength={120} required /></label>
          <DateField name="eta" label="预计交付时间（含时区）" required />
        </div>
        <label className="admin-check-row"><input type="checkbox" name="attested" required />
          <span>{selfFulfilled ? "已核对合法自有服务履约凭证" : simulated ? "该记录仅用于开发模拟" : "已核对供应商订单和实际支出凭证"}</span></label>
      </ActionForm>
    </details>
    {!unknown && <details className="form-panel"><summary>标记结果未知</summary>
      <ActionForm endpoint={endpoint} label="冻结采购与重试" values={(form) => ({ action: "unknown", attemptId, reason: text(form, "reason") })}>
        <label className="field"><span>异常原因</span><textarea name="reason" maxLength={800} required /></label>
      </ActionForm>
    </details>}
    <details className="form-panel"><summary>登记已核实失败</summary>
      <ActionForm endpoint={endpoint} label="记录已核实失败"
        values={(form) => ({ action: "failed", attemptId, reason: text(form, "reason"), evidenceRef: text(form, "evidenceRef"), attested: form.has("attested") })}>
        <label className="field"><span>失败原因</span><textarea name="reason" maxLength={800} required /></label>
        <label className="field"><span>未发生支出的核查凭证</span><input name="evidenceRef" maxLength={120} required /></label>
        <label className="admin-check-row"><input type="checkbox" name="attested" required /><span>已确认外部采购失败且未发生支出</span></label>
      </ActionForm>
    </details>
  </div>;
}

export function DeliveryForm({ id, requestId, kind, events }: { id: string; requestId: string; kind: DeliveryKind; events: DeliveryEventKind[] }) {
  const [event, setEvent] = useState(events[0]);
  const protectedKind = kind === "LICENSE" ? "ACTIVATION_CODE" : kind === "DIGITAL" ? "DIGITAL_MATERIAL" : undefined;
  return <ActionForm endpoint={url(true, id, "delivery")} label="保存交付记录" values={(form) => {
    const secret = text(form, "secret");
    return { requestId, event, summary: text(form, "summary"), instructions: text(form, "instructions"), occurredAt: text(form, "occurredAt"),
      expiresAt: text(form, "expiresAt"), carrier: text(form, "carrier"), trackingRef: text(form, "trackingRef"),
      evidenceRef: text(form, "evidenceRef"), secretKind: secret ? protectedKind : undefined, secret };
  }}>
    <div className="admin-field-grid">
      <label className="field"><span>交付阶段</span><select name="event" value={event} onChange={(e) => setEvent(e.target.value as DeliveryEventKind)}>
        {events.map((choice) => <option key={choice} value={choice}>{deliveryEventLabels[choice]}</option>)}
      </select></label>
      <label className="field"><span>交付凭证引用</span><input name="evidenceRef" maxLength={120} required={event === "SIGNED"} /></label>
      <DateField name="occurredAt" label="实际交付时间（含时区，留空使用当前时间）" />
      {kind !== "PHYSICAL" && <DateField name="expiresAt" label="资料有效期（可选，含时区）" />}
      {event === "SHIPPED" && <>
        <label className="field"><span>物流承运方</span><input name="carrier" maxLength={80} required /></label>
        <label className="field"><span>物流单号</span><input name="trackingRef" maxLength={120} required /></label>
      </>}
    </div>
    <label className="field"><span>客户可见摘要</span><textarea name="summary" minLength={2} maxLength={500} required /></label>
    <label className="field"><span>{kind === "API_CREDITS" ? "开通及使用说明" : kind === "LICENSE" ? "激活或直接授权说明" : "使用及交付说明"}</span>
      <textarea name="instructions" maxLength={800} /></label>
    {protectedKind && <label className="field"><span>{protectedKind === "ACTIVATION_CODE" ? "受保护激活码（可选）" : "受保护数字资料（可选，文本）"}</span>
      <textarea name="secret" maxLength={protectedKind === "ACTIVATION_CODE" ? 1024 : 16384} autoComplete="off" data-protected-input /></label>}
    <p className="field-hint">客户可见字段请勿填写激活码、账号密码或其他敏感资料。优先由供应商直接授权。</p>
  </ActionForm>;
}

export function RecipientForm({ id }: { id: string }) {
  return <ActionForm endpoint={url(false, id, "recipient")} label="确认收货资料" success="收货资料已加密保存。" values={(form) => ({
    name: text(form, "name"), phone: text(form, "phone"), address: text(form, "address"), confirmed: form.has("confirmed"),
  })}>
    <label className="field"><span>收货人</span><input name="name" maxLength={60} autoComplete="shipping name" required data-protected-input /></label>
    <label className="field"><span>联系电话</span><input name="phone" type="tel" maxLength={24} autoComplete="shipping tel" required data-protected-input /></label>
    <label className="field"><span>收货地址</span><textarea name="address" maxLength={250} autoComplete="shipping street-address" required data-protected-input /></label>
    <label className="admin-check-row"><input type="checkbox" name="confirmed" required /><span>我确认用于此订单的收货资料</span></label>
  </ActionForm>;
}

export function AcceptForm({ id, versionId, physical }: { id: string; versionId: string; physical: boolean }) {
  return <ActionForm endpoint={url(false, id, "accept")} label={physical ? "确认收货" : "确认验收"} values={() => ({ versionId })}>
    <label className="admin-check-row"><input type="checkbox" required /><span>我已核对并接受本次交付</span></label>
  </ActionForm>;
}

export function RefundRequestForm({ id }: { id: string }) {
  return <ActionForm endpoint={url(false, id, "refund-request")} label="登记退款诉求" values={(form) => ({ reason: text(form, "reason") })}>
    <label className="field"><span>诉求原因</span><select name="reason">
      <option value="NOT_DELIVERED">未交付</option><option value="QUALITY">交付质量</option><option value="OTHER">其他</option>
    </select></label>
    <p className="field-hint">登记后进入人工核查，订单不会自动退款。</p>
  </ActionForm>;
}

export function ProtectedAccess({ id, versionId, mode }: { id: string; versionId?: string; mode: "recipient" | "download" | "credential" }) {
  const hydrated = useHydrated();
  const [busy, setBusy] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const label = mode === "recipient" ? "查看收货资料" : mode === "download" ? "下载数字资料" : "查看激活码";
  async function reveal() {
    if (value) { setValue(""); return; }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url(mode === "recipient", id, mode === "recipient" ? "recipient" : "material"), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ versionId }),
      });
      if (!response.ok) { setError((await response.json() as { error?: string }).error ?? "资料暂不可用。"); return; }
      if (mode === "recipient") {
        const data = await response.json() as { name: string; phone: string; address: string };
        setValue([data.name, data.phone, data.address].join("\n"));
      } else if (mode === "download") {
        const download = URL.createObjectURL(await response.blob());
        const link = document.createElement("a");
        link.href = download;
        link.download = "delivery-material.txt";
        link.click();
        setTimeout(() => URL.revokeObjectURL(download), 1000);
      } else setValue(await response.text());
    } catch { setError("资料暂不可用。"); }
    finally { setBusy(false); }
  }
  return <div className="order-actions">
    <button className="button button-secondary" type="button" disabled={!hydrated || busy} onClick={reveal}>{value ? "隐藏资料" : label}</button>
    {error && <p className="field-error" role="alert">{error}</p>}
    {value && <p className="fulfillment-sensitive" role="status">{value}</p>}
  </div>;
}

export function AdditionalExpenseForm({ id, attemptId, simulated }: { id: string; attemptId: string; simulated: boolean }) {
  return <details><summary>{simulated ? "补登记模拟支出" : "补登记已发生的支出"}</summary>
    <ActionForm endpoint={url(true, id, "procurement")} label="保存异常支出"
      values={(form) => ({ action: "expense", attemptId, externalOrderRef: text(form, "externalOrderRef"),
        actualCostCents: Number(text(form, "actualCostCents")), evidenceRef: text(form, "evidenceRef"), attested: form.has("attested") })}>
      <div className="admin-field-grid">
        <label className="field"><span>额外供应商流水号</span><input name="externalOrderRef" required maxLength={120} /></label>
        <label className="field"><span>{simulated ? "模拟支出（人民币分）" : "实际支出（人民币分）"}</span>
          <input name="actualCostCents" type="number" min="0" max="2147483647" step="1" required /></label>
        <label className="field"><span>支出凭证引用</span><input name="evidenceRef" required maxLength={120} /></label>
      </div>
      <label className="admin-check-row"><input type="checkbox" name="attested" required />
        <span>{simulated ? "该记录仅用于开发模拟" : "已核对独立流水和实际支出凭证"}</span></label>
    </ActionForm>
  </details>;
}
