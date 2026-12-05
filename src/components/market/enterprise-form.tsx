"use client";

import Link from "next/link";
import { DemandActionForm, DemandConditions } from "@/components/demands/forms";
import { useIntentDraft } from "./intent";
import { Icon } from "./icon";

export function EnterpriseForm({ authenticated, inquiry, personal, fromGuide }: {
  authenticated: boolean; inquiry?: { id: string; label: string }; personal: boolean; fromGuide: boolean;
}) {
  const { draft, setDraft } = useIntentDraft();
  const entry = inquiry ? `?sku=${encodeURIComponent(inquiry.id)}` : personal ? "?type=personal" : fromGuide ? "?type=guide" : "";
  const fields = <>
    {inquiry && <p><strong>询价规格</strong> · {inquiry.label}</p>}
    <label className="field"><span>项目目标 <span className="required">必填</span></span>
      <textarea name="description" required minLength={2} maxLength={1500} value={draft} onChange={(event) => setDraft(event.target.value)}
        aria-describedby="scope-hint" placeholder="例如：将客服知识库与现有工单系统连接，让团队快速找到标准答复" />
    </label>
    <p className="field-hint" id="scope-hint">请勿填写客户资料、内部密钥或联系方式。</p>
    <DemandConditions />
  </>;
  return <div className="form-layout">
    <section className="form-panel" aria-labelledby="enterprise-fields">
      <h2 id="enterprise-fields">填写项目需求</h2>
      {authenticated ? <DemandActionForm endpoint="/api/demands/new/create" label="提交定制需求" mode="customer" primary next="/account/demands"
        values={{ source: inquiry ? "INQUIRY" : fromGuide ? "GUIDE" : personal ? "PERSONAL" : "ENTERPRISE", inquirySkuId: inquiry?.id, confirmed: true }}>
        {fields}
        <label className="admin-check-row"><input type="checkbox" required /><span>我确认保存以上信息，用于处理本次需求。</span></label>
      </DemandActionForm> : <div className="enterprise-fields">
        {fields}
        <Link href={`/login?next=${encodeURIComponent(`/enterprise${entry}`)}`} className="button button-primary">登录后提交需求</Link>
      </div>}
    </section>
    <aside className="form-aside">
      <span className="aside-icon"><Icon name="briefcase" size={24} /></span>
      <h2>项目评估需要的信息</h2>
      <ul className="enterprise-checklist">
        <li><strong>范围</strong><span>需要接入的系统、资料和团队。</span></li>
        <li><strong>交付</strong><span>期望交付的内容、时间和实施方式。</span></li>
        <li><strong>验收</strong><span>可以用来判断项目完成的条件。</span></li>
      </ul>
      <p className="field-hint">提交后可在「我的需求」查看进度和报价。</p>
    </aside>
  </div>;
}
