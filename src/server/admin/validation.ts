import { z } from "zod";
import { email, initialPassword, name } from "@/lib/auth/accounts";
import { roles } from "@/lib/auth/permissions";
import { scenarios } from "@/lib/catalog/types";

export const resources = ["categories", "products", "skus", "suppliers", "offers", "users"] as const;
export type Resource = (typeof resources)[number];
export function isResource(value: string): value is Resource {
  return resources.some((item) => item === value);
}

export const recordStatuses = ["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"] as const;
export const accountStatuses = ["ACTIVE", "DISABLED", "ARCHIVED"] as const;
export const offerStatuses = ["DRAFT", "CONFIRMED", "PAUSED", "ARCHIVED"] as const;
export const authorizations = ["PENDING", "VERIFIED", "REJECTED"] as const;
export const billings = ["ONE_TIME", "FIXED_PERIOD", "CREDIT_PACK", "PROJECT"] as const;
export const deliveries = ["LICENSE", "DIGITAL", "API_CREDITS", "MANUAL_SERVICE", "PHYSICAL", "CUSTOM_PROJECT"] as const;
export const artworks = ["documents", "video", "nodes", "compute"] as const;

const text = (max: number) => z.string().trim().min(1).max(max);
const nullableText = (max: number) => z.string().trim().max(max).optional().transform((value) => value || null);
const slug = z.string().trim().min(1).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const id = z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/);
const sceneIds = new Set<string>(scenarios.map(({ id }) => id));
const sceneValues = z.string().max(1000).optional().default("").transform((value) =>
  [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))]).refine((value) =>
  value.every((item) => sceneIds.has(item)), "请选择已知场景");

const numeric = z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)]);
const cents = numeric.pipe(z.number().int().min(0).max(2_147_483_647));
const nullableCents = z.union([z.literal(""), z.null(), cents]).optional().transform((value) => typeof value === "number" ? value : null);
const timestamp = z.iso.datetime({ offset: true });
const datetime = z.union([z.literal(""), z.null(), timestamp]).optional().transform((value) => value ? new Date(value) : null);
const state = z.enum(recordStatuses);
const auth = z.enum(authorizations);
const checked = z.union([z.boolean(), z.literal("on"), z.literal("false"), z.literal("true")])
  .optional().transform((value) => value === true || value === "on" || value === "true");

export const mediaReference = z.string().trim().max(1024).refine((value) => {
  if (/^\/market\/(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+\.(?:avif|webp|png|jpe?g)$/i.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && value.startsWith("https://");
  } catch {
    return false;
  }
}, "请使用 HTTPS 图片地址或站内商品图片");

export const meta = z.object({ id: id.optional(), revision: timestamp.optional() }).refine((value) => Boolean(value.id) === Boolean(value.revision));
export const categoryForm = z.object({
  slug, name, parentId: z.union([id, z.literal("")]).optional().transform((value) => value || null),
  status: state, artwork: z.enum(artworks), sortOrder: numeric.pipe(z.number().int().min(0).max(99999)),
});
export const productForm = z.object({
  slug, name, status: state, categoryId: id, summary: text(220), description: text(6000),
  audience: text(500), scenes: sceneValues,
  coverUrl: z.union([mediaReference, z.literal("")]).optional().transform((value) => value || null),
  detailMedia: z.string().max(8192).optional().default("").transform((value) =>
    [...new Set(value.split(/\r?\n/).map((url) => url.trim()).filter(Boolean))]).pipe(z.array(mediaReference).max(8)),
});
export const skuForm = z.object({
  productId: id, code: slug, name, description: text(1200), audience: text(500), scenes: sceneValues, status: state,
  priceMode: z.enum(["FIXED", "QUOTE"]), priceCents: nullableCents, billingKind: z.enum(billings), billingLabel: text(48),
  deliveryKind: z.enum(deliveries), delivery: text(2000), timing: text(200), limits: text(1500),
  refundPolicyVersion: text(64), support: text(1500), saleEnabled: checked,
  minMarginBps: nullableCents.refine((value) => value === null || (value >= 1 && value <= 10_000), "毛利下限须为 1–10000 基点"),
  authorization: auth, authorizationRef: nullableText(500),
}).superRefine((value, context) => {
  if (value.authorization === "VERIFIED" && !value.authorizationRef) context.addIssue({
    code: "custom", path: ["authorizationRef"], message: "已核验规格需要内部证据引用",
  });
  if (value.priceMode === "FIXED" && (value.priceCents === null || value.priceCents <= 0 || value.billingKind === "PROJECT")) context.addIssue({
    code: "custom", path: ["priceCents"], message: "固定价须为正整数分，并选择非项目计费方式",
  });
  if (value.priceMode === "QUOTE" && (value.priceCents !== null || value.saleEnabled)) context.addIssue({
    code: "custom", path: ["priceCents"], message: "询价规格不填写固定价或启用固定价销售",
  });
});
export const supplierForm = z.object({
  code: slug, name, status: state, contactRef: nullableText(500), notes: nullableText(1200),
});
export const offerForm = z.object({
  supplierId: id, skuId: id, label: text(100), status: z.enum(offerStatuses), costCents: nullableCents, selfFulfilled: z.boolean().optional(),
  authorization: auth, authorizationRef: nullableText(500), validFrom: datetime, validUntil: datetime, leadTime: text(200),
}).superRefine((value, context) => {
  if (value.authorization === "VERIFIED" && !value.authorizationRef) context.addIssue({
    code: "custom", path: ["authorizationRef"], message: "已核验供货需要内部证据引用",
  });
  if ((value.status === "CONFIRMED" && (!value.validFrom || !value.validUntil)) ||
      (value.validFrom && value.validUntil && value.validFrom >= value.validUntil)) context.addIssue({
    code: "custom", path: ["validUntil"], message: "已确认供货须填写有效期，结束时刻须晚于开始时刻",
  });
});
export const userForm = z.object({
  name, email, role: z.enum(roles), status: z.enum(accountStatuses),
  password: z.union([initialPassword, z.literal("")]).optional(),
});
