import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional()),
  AI_ENABLED: z.enum(["true", "false"]).default("false"),
  PAYMENT_PROVIDER: z.enum(["disabled", "mock"]).default("disabled"),
}).superRefine((value, context) => {
  if (value.NODE_ENV === "production" && !value.DATABASE_URL) {
    context.addIssue({ code: "custom", path: ["DATABASE_URL"], message: "生产环境必须配置 DATABASE_URL" });
  }
  if (value.NODE_ENV === "production" && value.PAYMENT_PROVIDER === "mock") {
    context.addIssue({ code: "custom", path: ["PAYMENT_PROVIDER"], message: "生产环境禁止 mock 支付" });
  }
});

const result = schema.safeParse(process.env);
if (!result.success) throw new Error(`环境配置无效：${z.prettifyError(result.error)}`);
export const env = result.data;
