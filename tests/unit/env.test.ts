import { afterEach, describe, expect, it, vi } from "vitest";

describe("环境配置", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  it("开发环境不要求付费服务凭证", async () => {
    vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("DATABASE_URL", "");
    const { env } = await import("@/lib/env");
    expect(env.AI_ENABLED).toBe("false"); expect(env.PAYMENT_PROVIDER).toBe("disabled");
  });
  it("生产环境缺少数据库配置时明确失败", async () => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("DATABASE_URL", "");
    await expect(import("@/lib/env")).rejects.toThrow("生产环境必须配置 DATABASE_URL");
  });
  it("拒绝启用缺少正式审批或商户信息的人工收款", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("PAYMENT_PROVIDER", "manual");
    vi.stubEnv("MANUAL_PAYMENT_APPROVAL_REF", "");
    await expect(import("@/lib/env")).rejects.toThrow("人工收款须配置已确认的资质引用");
  });
  it("正式退款审批引用须绑定已确认的正式收款配置", async () => {
    vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("PAYMENT_PROVIDER", "disabled");
    vi.stubEnv("MANUAL_REFUND_APPROVAL_REF", "TEST-ONLY-APPROVAL");
    await expect(import("@/lib/env")).rejects.toThrow("正式退款须启用已核准的人工商户渠道");
  });
  it("生产环境拒绝 mock 支付", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "postgresql://user:pass@localhost:5432/db");
    vi.stubEnv("PAYMENT_PROVIDER", "mock");
    await expect(import("@/lib/env")).rejects.toThrow("生产环境禁止 mock 支付");
  });
  it("生产环境拒绝隔离贸易配置和验收库", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PAYMENT_PROVIDER", "disabled");
    vi.stubEnv("WECHAT_PAY_ISOLATED", "1");
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/ai_market_stage08b_prodtest");
    await expect(import("@/lib/env")).rejects.toThrow("生产环境禁止使用隔离交易配置");
    vi.resetModules();
    vi.stubEnv("WECHAT_PAY_ISOLATED", "0");
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/ai_market_stage08b_e2e");
    await expect(import("@/lib/env")).rejects.toThrow("生产环境禁止使用隔离交易配置");
  });

});
