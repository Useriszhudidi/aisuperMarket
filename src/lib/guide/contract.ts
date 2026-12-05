import { z } from "zod";
import { scenarios } from "@/lib/catalog/types";

export const maxIntentLength = 240;
export const maxBudgetCents = 1_000_000_000;
export const audienceLabels = { personal: "个人使用", business: "企业或团队使用" } as const;
export const deliveryOptions = [
  ["LICENSE", "授权激活"], ["DIGITAL", "数字资料"], ["API_CREDITS", "额度开通"],
  ["MANUAL_SERVICE", "人工服务"], ["PHYSICAL", "实物交付"], ["CUSTOM_PROJECT", "定制项目"],
] as const;
export const billingLabels = {
  ONE_TIME: "一次性购买", FIXED_PERIOD: "固定周期预付", CREDIT_PACK: "按额度包购买", PROJECT: "项目计费",
} as const;
export const restrictionLabels = {
  commercial: "允许商用", offline: "本地部署或离线使用", team: "支持多人使用",
} as const;

export const audienceIds = ["personal", "business"] as const;
export const scenarioIds = scenarios.map(({ id }) => id);
export const deliveryIds = deliveryOptions.map(([id]) => id);
export const restrictionIds = ["commercial", "offline", "team"] as const;
export const evidenceIds = ["name", "keywords", "scenario", "audience", "budget", "delivery", "restriction", "quote"] as const;

export const guideInput = z.strictObject({
  intent: z.string().trim().min(2).max(maxIntentLength),
  scenario: z.enum(scenarioIds).optional(),
  audience: z.enum(audienceIds).optional(),
  budgetCents: z.number().int().min(0).max(maxBudgetCents).optional(),
  deliveryKind: z.enum(deliveryIds).optional(),
  restrictions: z.array(z.enum(restrictionIds)).max(3).optional(),
});
export const personalDemandInput = guideInput.extend({
  audience: z.literal("personal"),
  confirmed: z.literal(true),
  fromGuide: z.literal(true).optional(),
  requestId: z.uuid(),
});

export type GuideInput = z.infer<typeof guideInput>;
export type Audience = (typeof audienceIds)[number];
export type Restriction = (typeof restrictionIds)[number];
export type Evidence = (typeof evidenceIds)[number];

export function yuanToCents(value: string): number | undefined {
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(value.trim().normalize("NFKC"));
  if (!match) return undefined;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return cents <= maxBudgetCents ? cents : undefined;
}
