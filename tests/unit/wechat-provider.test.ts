import { beforeAll, describe, expect, it } from "vitest";
import { parseWeChatConfig } from "@/server/payments/wechat/config";
import { WeChatPayProvider } from "@/server/payments/wechat/provider";
import { weChatFixtureEnv, weChatGateway } from "../fixtures/wechat-gateway";

const settings = { ...weChatFixtureEnv(), NODE_ENV: "test", DATABASE_URL: "postgresql://127.0.0.1/ai_market_stage08b_test_unit" };
const gateway = weChatGateway(settings);
const config = parseWeChatConfig(settings)!;
const ref = "AM0123456789abcdef0123456789abcd";

async function prepare() {
  const provider = new WeChatPayProvider(config, gateway.transport);
  await provider.create({ externalRef: ref, description: "本地签名测试", amountCents: 12000, expiresAt: new Date(Date.now() + 600_000) });
  gateway.capture(ref);
  return provider;
}

describe("WeChat Pay API v3 cryptographic contract", () => {
  beforeAll(prepare);
  it("requires complete HTTPS configuration and hard-blocks missing fixture transport", async () => {
    expect(config).not.toBeNull();
    for (const overrides of [{ WECHAT_PAY_API_V3_KEY: "" }, { WECHAT_PAY_MERCHANT_PRIVATE_KEY: "invalid" },
      { WECHAT_PAY_PUBLIC_KEY_ID: "wrong" }, { WECHAT_PAY_NOTIFY_URL: "http://merchant.test/api/payments/wechat/notification" },
      { WECHAT_PAY_REFUND_NOTIFY_URL: "https://merchant.test/wrong" }]) {
      expect(parseWeChatConfig({ ...settings, ...overrides })).toBeNull();
    }
    expect(parseWeChatConfig({ ...settings, NODE_ENV: "production" })).toBeNull();
    expect(parseWeChatConfig({ ...settings, DATABASE_URL: "postgresql://127.0.0.1/ai_market" })).toBeNull();
    expect(() => new WeChatPayProvider({ ...config, isolated: false }, gateway.transport)).toThrow();
    await expect(new WeChatPayProvider(config).query(ref)).rejects.toMatchObject({ status: 503 });
  });

  it("validates request signing, signed response and genuine AES-GCM notifications", async () => {
    const provider = new WeChatPayProvider(config, gateway.transport);
    const { raw, headers } = gateway.notification(ref);
    const valid = await provider.verifyNotification(raw, headers);
    expect(valid).toMatchObject({ outTradeNo: ref, amountCents: 12000, currencyCode: "CNY" });
    await expect(provider.query(ref)).resolves.toMatchObject({ state: "SUCCESS", capture: { externalRef: valid.externalRef } });

    gateway.faults.query = "bad-signature";
    await expect(provider.query(ref)).rejects.toMatchObject({ status: 503 });
    gateway.faults.query = "bad-identity";
    await expect(provider.query(ref)).rejects.toMatchObject({ status: 400 });
    delete gateway.faults.query;
  });

  it("rejects modified raw bodies, invalid signatures, key IDs, keys and stale or future signatures", async () => {
    const provider = new WeChatPayProvider(config, gateway.transport);
    const { raw, headers } = gateway.notification(ref);
    await expect(provider.verifyNotification(raw + "\n", headers)).rejects.toMatchObject({ status: 401 });
    const invalid = new Headers(headers);
    invalid.set("Wechatpay-Signature", Buffer.alloc(256, 4).toString("base64"));
    await expect(provider.verifyNotification(raw, invalid)).rejects.toMatchObject({ status: 401 });
    invalid.set("Wechatpay-Signature", headers.get("Wechatpay-Signature")!);
    invalid.set("Wechatpay-Serial", "PUB_KEY_ID_9999");
    await expect(provider.verifyNotification(raw, invalid)).rejects.toMatchObject({ status: 401 });
    const wrong = parseWeChatConfig({ ...settings, ...weChatFixtureEnv() })!;
    const wrongPublic = new WeChatPayProvider({ ...config, publicKey: wrong.publicKey }, gateway.transport);
    await expect(wrongPublic.verifyNotification(raw, headers)).rejects.toMatchObject({ status: 401 });
    for (const delta of [-301, 301]) {
      await expect(provider.verifyNotification(raw, gateway.signedHeaders(raw, Math.floor(Date.now() / 1000) + delta))).rejects.toMatchObject({ status: 401 });
    }
    const wrongAes = new WeChatPayProvider({ ...config, apiKey: wrong.apiKey }, gateway.transport);
    await expect(wrongAes.verifyNotification(raw, headers)).rejects.toMatchObject({ status: 400 });
  });

  it("rejects signed but mismatched merchant, App ID, trade type and status", async () => {
    const provider = new WeChatPayProvider(config, gateway.transport);
    for (const data of [{ mchid: "1900111111" }, { appid: "wx1111111111111111" }, { trade_type: "H5" }, { trade_state: "NOTPAY" }]) {
      const notification = gateway.notification(ref, data);
      await expect(provider.verifyNotification(notification.raw, notification.headers)).rejects.toMatchObject({ status: 400 });
    }
  });
});
