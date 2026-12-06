import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional()),
  WECHAT_PAY_ISOLATED: z.enum(["0", "1"]).optional(),
  AI_ENABLED: z.enum(["true", "false"]).default("false"),
  AI_PROVIDER: z.string().optional(),
  PAYMENT_PROVIDER: z.enum(["disabled", "mock", "manual", "wechat"]).default("disabled"),
  MANUAL_PAYMENT_APPROVAL_REF: z.string().trim().max(100).optional(),
  MANUAL_PAYMENT_ENTITY: z.string().trim().max(120).optional(),
  MANUAL_PAYMENT_MERCHANT: z.string().trim().regex(/^[A-Za-z0-9_-]{2,100}$/).optional(),
  MANUAL_PAYMENT_CHANNEL: z.enum(["CORPORATE_BANK_TRANSFER", "APPROVED_MERCHANT"]).optional(),
  MANUAL_PAYMENT_DESTINATION: z.string().trim().max(500).optional(),
  MANUAL_REFUND_APPROVAL_REF: z.string().trim().min(1).max(100).optional(),
  MANUAL_PAYMENT_ADMIN_IDS: z.string().trim().max(2000).optional(),
}).superRefine((value, context) => {
  if (value.NODE_ENV === "production" && !value.DATABASE_URL) {
    context.addIssue({ code: "custom", path: ["DATABASE_URL"], message: "生产环境必须配置 DATABASE_URL" });
  }
  if (value.NODE_ENV === "production" && (value.WECHAT_PAY_ISOLATED === "1" ||
      (value.DATABASE_URL && URL.canParse(value.DATABASE_URL) && /^\/ai_market_stage[0-9a-z]+_(?:test|e2e)(?:_[a-z0-9]+)?$/i.test(new URL(value.DATABASE_URL).pathname)))) {
    context.addIssue({ code: "custom", path: ["DATABASE_URL"], message: "生产环境禁止使用隔离交易配置或验收数据库" });
  }
  if (value.PAYMENT_PROVIDER === "manual" && !(
    value.MANUAL_PAYMENT_APPROVAL_REF && value.MANUAL_PAYMENT_ENTITY && value.MANUAL_PAYMENT_MERCHANT &&
    value.MANUAL_PAYMENT_CHANNEL && value.MANUAL_PAYMENT_DESTINATION
  )) context.addIssue({ code: "custom", path: ["PAYMENT_PROVIDER"], message: "人工收款须配置已确认的资质引用、经营主体及正式商户渠道" });
  if (value.MANUAL_REFUND_APPROVAL_REF && value.PAYMENT_PROVIDER !== "manual") {
    context.addIssue({ code: "custom", path: ["MANUAL_REFUND_APPROVAL_REF"], message: "正式退款须启用已核准的人工商户渠道" });
  }
  if (value.NODE_ENV === "production" && value.PAYMENT_PROVIDER === "mock") {
    context.addIssue({ code: "custom", path: ["PAYMENT_PROVIDER"], message: "生产环境禁止 mock 支付" });
  }
});

const result = schema.safeParse(process.env);
if (!result.success) throw new Error(`环境配置无效：${z.prettifyError(result.error)}`);
export const env = result.data;
