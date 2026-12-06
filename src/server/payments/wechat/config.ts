import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { localDatabase } from "../../../../prisma/development-target";
import { env } from "@/lib/env";

export type WeChatConfig = {
  merchantId: string;
  isolated?: boolean;
  appId: string;
  merchantKey: KeyObject;
  merchantSerial: string;
  apiKey: Buffer;
  publicKey: KeyObject;
  publicKeyId: string;
  notifyUrl: string;
  refundNotifyUrl: string;
};

function httpsEndpoint(value: string | undefined, path: string) {
  if (!value || value.length > 255) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.pathname === path &&
      !url.username && !url.password && !url.hash && !url.search;
  } catch { return false; }
}

export function parseWeChatConfig(input: Record<string, string | undefined>): WeChatConfig | null {
  const { WECHAT_PAY_MCHID: merchantId, WECHAT_PAY_APPID: appId, WECHAT_PAY_MERCHANT_SERIAL: merchantSerial,
    WECHAT_PAY_API_V3_KEY: secret, WECHAT_PAY_PUBLIC_KEY_ID: publicKeyId, WECHAT_PAY_NOTIFY_URL: notifyUrl,
    WECHAT_PAY_REFUND_NOTIFY_URL: refundNotifyUrl } = input;
  if (!merchantId || !/^\d{6,32}$/.test(merchantId) || !appId || !/^wx[\da-f]{16}$/i.test(appId) ||
      !merchantSerial || !/^[\dA-F]{1,64}$/.test(merchantSerial) ||
      !publicKeyId || !/^PUB_KEY_ID_\d{1,64}$/.test(publicKeyId) ||
      !secret || !/^[\x21-\x7e]{32}$/.test(secret) ||
      !notifyUrl || !httpsEndpoint(notifyUrl, "/api/payments/wechat/notification") ||
      !refundNotifyUrl || !httpsEndpoint(refundNotifyUrl, "/api/payments/wechat/refund-notification")) return null;
  try {
    const isolated = input.WECHAT_PAY_ISOLATED === "1";
    if (isolated) {
      if (input.NODE_ENV === "production") return null;
      localDatabase(input.DATABASE_URL, /^ai_market_stage(?:03|04a|04b|05a|05b|06a|06b|07a|07b|08a|08b)_(?:test|e2e)(?:_[a-z0-9]+)?$/);
    }
    const merchantKey = createPrivateKey(input.WECHAT_PAY_MERCHANT_PRIVATE_KEY?.replaceAll("\\n", "\n") ?? "");
    const publicPem = input.WECHAT_PAY_PUBLIC_KEY?.replaceAll("\\n", "\n") ?? "";
    if (!publicPem.trimStart().startsWith("-----BEGIN PUBLIC KEY-----")) return null;
    const publicKey = createPublicKey(publicPem);
    if ([merchantKey, publicKey].some((key) => key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength !== 2048)) return null;
    return { merchantId, isolated, appId, merchantSerial, apiKey: Buffer.from(secret), merchantKey, publicKey,
      publicKeyId, notifyUrl, refundNotifyUrl };
  } catch { return null; }
}

export const weChatConfig = parseWeChatConfig(process.env);
export const weChatCheckoutOpen = env.PAYMENT_PROVIDER === "wechat" && weChatConfig !== null &&
  Boolean(process.env.WECHAT_PAY_LIVE_APPROVAL_REF?.trim());
export const weChatRefundOpen = weChatConfig !== null && Boolean(process.env.WECHAT_PAY_REFUND_APPROVAL_REF?.trim());
export const weChatProviderName = (config: WeChatConfig) => config.isolated ? "wechat_test" : "wechat";
export const isWeChatProvider = (provider: string) => provider === "wechat" || provider === "wechat_test";
