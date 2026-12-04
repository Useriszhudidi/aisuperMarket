import { roleLabels, roles } from "@/lib/auth/permissions";
import { scenarios } from "@/lib/catalog/types";
import { statusLabels } from "@/server/admin/read";
import { deliveryLabels } from "@/server/catalog/public";
import { accountStatuses, artworks, authorizations, billings, deliveries, offerStatuses, recordStatuses, type Resource } from "@/server/admin/validation";

type Option = { value: string; label: string };
type Kind = "number" | "textarea" | "select" | "checkbox" | "scenes" | "email" | "password";
type Field = {
  name: string; label: string; kind?: Kind; choices?: readonly Option[]; default?: string; help?: string;
  placeholder?: string; optional?: boolean; locked?: boolean; max?: number;
};

const options = (values: readonly string[], labels: Record<string, string>) => values.map((value) => ({ value, label: labels[value] ?? value }));
const name: Field = { name: "name", label: "名称", max: 80 };
const slug: Field = { name: "slug", label: "公开标识", placeholder: "例如：document-assistant", max: 80 };
const code: Field = { ...slug, name: "code", label: "内部编码" };
const state: Field = { name: "status", label: "状态", kind: "select", choices: options(recordStatuses, statusLabels), default: "DRAFT" };
const auth: Field = { name: "authorization", label: "授权核验状态", kind: "select", choices: options(authorizations, statusLabels), default: "PENDING" };
const proof: Field = { name: "authorizationRef", label: "内部授权证据引用", optional: true, max: 500, help: "填写内部证据编号；公开目录不显示。已核验时必填。" };
const audience: Field = { name: "audience", label: "适用人群", kind: "textarea", max: 500 };
const scenes: Field = { name: "scenes", label: "使用场景", kind: "scenes", optional: true };
const description: Field = { name: "description", label: "详细介绍", kind: "textarea", max: 6000 };

const fields: Record<Resource, readonly Field[]> = {
  categories: [name, slug, { name: "parentId", label: "上级分类", kind: "select", optional: true },
    { name: "artwork", label: "默认类别概念图", kind: "select", choices: options(artworks, {
      documents: "文档", video: "影像", nodes: "工作流", compute: "算力",
    }), default: "documents" }, { name: "sortOrder", label: "排序序号", kind: "number", default: "0" }, state],
  products: [name, slug, { name: "categoryId", label: "分类", kind: "select" }, state,
    { name: "summary", label: "列表摘要", kind: "textarea", max: 220 }, description, audience, scenes,
    { name: "coverUrl", label: "独立封面地址", optional: true, max: 1024, placeholder: "https://… 或 /market/…" },
    { name: "detailMedia", label: "详情图片地址", kind: "textarea", optional: true, max: 8192, help: "每行一个 HTTPS 或站内商品图片地址，最多 8 张。" }],
  skus: [
    { name: "productId", label: "所属商品", kind: "select", locked: true }, code, name, state,
    { ...description, label: "规格说明", max: 1200 }, audience, scenes,
    { name: "priceMode", label: "价格模式", kind: "select", choices: options(["FIXED", "QUOTE"], { FIXED: "固定价", QUOTE: "询价" }), default: "QUOTE" },
    { name: "priceCents", label: "固定价（人民币分）", kind: "number", optional: true },
    { name: "billingKind", label: "结算方式", kind: "select", choices: options(billings, {
      ONE_TIME: "一次性", FIXED_PERIOD: "固定周期预付", CREDIT_PACK: "额度包", PROJECT: "项目交付",
    }), default: "PROJECT" },
    { name: "billingLabel", label: "计费单位说明", max: 48, placeholder: "例如：月、包或按项目" },
    { name: "deliveryKind", label: "交付类型", kind: "select", choices: options(deliveries, deliveryLabels), default: "DIGITAL" },
    { name: "delivery", label: "交付内容", kind: "textarea", max: 2000 },
    { name: "timing", label: "预计交付时效", max: 200 },
    { name: "limits", label: "使用限制", kind: "textarea", max: 1500 },
    { name: "refundPolicyVersion", label: "退款条款版本", max: 64 },
    { name: "support", label: "售后及退款条款说明", kind: "textarea", max: 1500 },
    auth, proof, { name: "minMarginBps", label: "毛利下限（基点）", kind: "number", optional: true, help: "1000 基点等于 10%。启用固定价销售时必填。" },
    { name: "saleEnabled", label: "启用固定价销售资格", kind: "checkbox", help: "必须同时通过授权、有效供货和毛利校验。正式下单和支付暂未开放。" },
  ],
  suppliers: [name, code, state,
    { name: "contactRef", label: "内部联系资料引用", optional: true, max: 500 },
    { name: "notes", label: "运营备注", optional: true, kind: "textarea", max: 1200 }],
  offers: [
    { name: "supplierId", label: "供应商", kind: "select", locked: true },
    { name: "skuId", label: "关联规格", kind: "select", locked: true },
    { name: "label", label: "供货方案名称", max: 100 },
    { ...state, choices: options(offerStatuses, statusLabels) }, auth, proof,
    { name: "costCents", label: "进货成本（人民币分）", kind: "number", optional: true },
    { name: "validFrom", label: "有效期起始", optional: true, placeholder: "2026-12-04T09:00:00+08:00" },
    { name: "validUntil", label: "有效期截止", optional: true, placeholder: "2026-12-31T18:00:00+08:00" },
    { name: "leadTime", label: "供货时效", max: 200 },
    { name: "selfFulfilled", label: "合法自有履约", kind: "checkbox", help: "仅管理员可变更。验收凭证需引用已核验的自有授权或履约记录。" },
  ],
  users: [name, { name: "email", label: "账号邮箱", kind: "email", locked: true, max: 254 },
    { ...state, choices: options(accountStatuses, statusLabels), default: "ACTIVE" },
    { name: "role", label: "角色", kind: "select", choices: options(roles, roleLabels), default: "CUSTOMER" },
    { name: "password", label: "初始密码", kind: "password", help: "至少 16 个字符。请通过受控渠道交付初始密码。" }],
};

function displayValue(value: unknown, separator: string) {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.join(separator);
  if (typeof value === "number" || typeof value === "string") return String(value);
  return undefined;
}

export function EditorFields({ resource, row, selections, defaults }: {
  resource: Resource; row: Record<string, unknown> | null; selections: Record<string, Option[]>; defaults: Record<string, string>;
}) {
  return <div className="admin-field-grid">{fields[resource].filter((field) => !(row && field.kind === "password")).map((field) => {
    const { name, label, kind, help, optional, placeholder, max } = field;
    const value = displayValue(row?.[name], name === "detailMedia" ? "\n" : ",") ?? defaults[name] ?? field.default ?? "";
    const choices = selections[name] ?? field.choices;
    const locked = Boolean(row && field.locked);
    if (kind === "scenes") return <fieldset className="admin-checks" key={name}>
      <legend>{label}</legend>
      <div>{scenarios.map((scene) => <label className="filter-option" key={scene.id}>
        <input type="checkbox" name={name} value={scene.id} defaultChecked={value.split(",").includes(scene.id)} />{scene.name}
      </label>)}</div>
    </fieldset>;
    if (kind === "checkbox") return <label className="admin-check-row" key={name}>
      <input type="checkbox" name={name} defaultChecked={row?.[name] === true} /><span>{label}<small>{help}</small></span>
    </label>;
    return <label className={`field${kind === "textarea" ? " admin-wide" : ""}`} key={name}>
      <span>{label}{optional && <span className="optional"> 选填</span>}</span>
      {kind === "textarea" ? <textarea name={name} required={!optional} defaultValue={value} maxLength={max} />
        : kind === "select" ? <>
          {locked && <input type="hidden" name={name} value={value} />}
          <select name={locked ? undefined : name} required={!optional} defaultValue={value} disabled={locked}>
            <option value="" disabled={!optional}>{optional ? "无" : "请选择"}</option>
            {value && !choices?.some((choice) => choice.value === value) && <option value={value}>已归档或不可用</option>}
            {choices?.map((choice) => <option value={choice.value} key={choice.value}>{choice.label}</option>)}
          </select>
        </> : <input name={name} required={!optional} type={kind ?? "text"} defaultValue={value}
          placeholder={placeholder} maxLength={kind === "password" ? 128 : max} minLength={kind === "password" ? 16 : undefined}
          readOnly={locked} min={kind === "number" ? 0 : undefined} step={kind === "number" ? 1 : undefined}
          autoComplete={kind === "password" ? "new-password" : undefined} />}
      {help && <small className="field-hint">{help}</small>}
    </label>;
  })}</div>;
}
