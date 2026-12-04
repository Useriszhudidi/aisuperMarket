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
  it("生产环境拒绝 mock 支付", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "postgresql://user:pass@localhost:5432/db");
    vi.stubEnv("PAYMENT_PROVIDER", "mock");
    await expect(import("@/lib/env")).rejects.toThrow("生产环境禁止 mock 支付");
  });
});
