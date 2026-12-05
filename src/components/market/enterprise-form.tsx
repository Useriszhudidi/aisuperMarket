"use client";

import { useEffect, useRef, useState } from "react";
import { useHydrated } from "./hydration";
import { useIntentDraft } from "./intent";
import { Icon } from "./icon";
import { PreviewNote } from "./ui";

const projects = ["知识库搭建", "业务流程自动化", "团队工具部署", "其他项目"] as const;

type Draft = { project: string; scope: string; timing: string; budget: string };
const empty: Draft = { project: "", scope: "", timing: "", budget: "" };

export function EnterpriseForm() {
  const { draft: initialScope } = useIntentDraft();
  const [draft, setDraft] = useState<Draft>(() => ({ ...empty, scope: initialScope }));
  const hydrated = useHydrated();
  const [review, setReview] = useState(false);
  const [scopeError, setScopeError] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (review) title.current?.focus();
  }, [review]);

  return <div className="form-layout">
    <div className="form-panel">
      <h2 tabIndex={-1} ref={title}>{review ? "需求预览" : "填写项目需求"}</h2>
      <PreviewNote>需求受理暂未开放。本页可预览项目说明，内容仅保留在当前页面。</PreviewNote>
      {review ? <>
        <p role="status" className="review-status"><Icon name="check" size={18} />已生成本地预览</p>
        <dl className="summary-list">
          <div><dt>项目类型</dt><dd>{draft.project}</dd></div><div><dt>项目目标</dt><dd>{draft.scope}</dd></div>
          <div><dt>期望时间</dt><dd>{draft.timing || "未填写"}</dd></div><div><dt>预算范围</dt><dd>{draft.budget || "未填写"}</dd></div>
        </dl>
        <button type="button" className="button button-secondary" onClick={() => { setReview(false); title.current?.focus(); }}>返回编辑</button>
      </> : <form className="enterprise-fields" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const scope = String(form.get("scope") ?? "").trim();
        if (!scope) {
          setScopeError(true);
          event.currentTarget.querySelector("textarea")?.focus();
          return;
        }
        setScopeError(false);
        setDraft({ scope, project: String(form.get("project") ?? ""),
          timing: String(form.get("timing") ?? "").trim(), budget: String(form.get("budget") ?? "").trim() });
        setReview(true);
      }}>
        <label className="field"><span>项目类型 <span className="required">必填</span></span>
          <select name="project" required defaultValue={draft.project}>
            <option value="" disabled>请选择</option>
            {projects.map((project) => <option key={project}>{project}</option>)}
          </select>
        </label>
        <label className="field"><span>项目目标 <span className="required">必填</span></span>
          <textarea name="scope" required maxLength={500} defaultValue={draft.scope}
            aria-invalid={scopeError} aria-describedby={scopeError ? "scope-error scope-hint" : "scope-hint"}
            onChange={() => { if (scopeError) setScopeError(false); }}
            placeholder="例如：将客服知识库与现有工单系统连接，让团队快速找到标准答复" />
        </label>
        {scopeError && <p id="scope-error" className="field-error" role="alert">请填写项目目标。</p>}
        <p className="field-hint" id="scope-hint">最多 500 字。请勿填写客户资料、内部密钥或联系方式。</p>
        <div className="field-row">
          <label className="field"><span>期望时间 <span className="optional">选填</span></span>
            <input name="timing" maxLength={50} defaultValue={draft.timing} placeholder="例如：一个月内" /></label>
          <label className="field"><span>预算范围 <span className="optional">选填</span></span>
            <input name="budget" maxLength={50} defaultValue={draft.budget} placeholder="例如：1–3 万元" /></label>
        </div>
        <button type="submit" disabled={!hydrated} className="button button-primary">预览需求<Icon name="arrow" size={17} /></button>
      </form>}
    </div>
    <aside className="form-aside">
      <span className="aside-icon"><Icon name="briefcase" size={24} /></span>
      <h2>项目评估需要的信息</h2>
      <ul className="enterprise-checklist">
        <li><strong>范围</strong><span>需要接入的系统、资料和团队。</span></li>
        <li><strong>交付</strong><span>期望交付的内容、时间和实施方式。</span></li>
        <li><strong>验收</strong><span>可以用来判断项目完成的条件。</span></li>
      </ul>
    </aside>
  </div>;
}
