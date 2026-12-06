import { createDecipheriv, createHash, randomBytes, sign, verify } from "node:crypto";
import { z } from "zod";
import { HttpError, readText } from "@/lib/http";
import type { PaymentProvider, RefundIntent } from "@/lib/payments/types";
import { weChatProviderName, type WeChatConfig } from "./config";
import { channelAmounts, refundResponse, type ChannelAmounts, type VerifiedWeChatRefund } from "./protocol";

const origin = "https://api.mch.weixin.qq.com";
const endpoint = "/v3/pay/transactions";
const bodyLimit = 32_768;
const signatureWindowSeconds = 300;
const outTradeNo = z.string().regex(/^[A-Za-z0-9_-]{6,32}$/);
const transactionRef = z.string().regex(/^\d{1,32}$/);
const currency = z.string().regex(/^[A-Z]{3}$/);
const datetime = z.iso.datetime({ offset: true });
const tradeStates = z.enum(["SUCCESS", "REFUND", "NOTPAY", "CLOSED", "REVOKED", "USERPAYING", "PAYERROR", "ACCEPT"]);
const transaction = z.object({
  appid: z.string(), mchid: z.string(), out_trade_no: outTradeNo, trade_type: z.string().optional(),
  trade_state: tradeStates, transaction_id: transactionRef.optional(), success_time: datetime.optional(),
  amount: channelAmounts.extend({ currency }).optional(),
});
const nativeUrl = z.string().regex(/^weixin:\/\/wxpay\/bizpayurl\?[^\s]{1,1000}$/);
const notification = z.object({
  id: z.string().regex(/^[\da-zA-Z_-]{1,100}$/), create_time: datetime, resource_type: z.literal("encrypt-resource"),
  event_type: z.string(),
  resource: z.object({ algorithm: z.literal("AEAD_AES_256_GCM"), original_type: z.string(),
    ciphertext: z.base64().max(bodyLimit), associated_data: z.string().max(256).optional(), nonce: z.string() }),
});

export type NativeIntent = { externalRef: string; description: string; amountCents: number; expiresAt: Date };
export type NativeCreation = { codeUrl: string };
type NativeState = Exclude<z.infer<typeof tradeStates>, "SUCCESS" | "REFUND"> | "NOT_FOUND";

class VerifiedWeChatCapture {
  declare private readonly verified: true;
  private constructor(
    readonly merchantId: string, readonly appId: string, readonly outTradeNo: string,
    readonly externalRef: string, readonly amountCents: number, readonly currencyCode: string,
    readonly receivedAt: string, readonly eventKey: string, readonly channelRefunded: boolean,
    readonly channelAmounts: ChannelAmounts, readonly isolated: boolean,
  ) {}

  static fromVerified(data: z.infer<typeof transaction>, isolated: boolean, eventKey?: string) {
    if (!data.transaction_id || !data.amount?.total || !data.success_time) throw new HttpError(400, "微信交易到账字段不完整。");
    const receivedAt = new Date(data.success_time).toISOString();
    return new VerifiedWeChatCapture(data.mchid, data.appid, data.out_trade_no, data.transaction_id, data.amount.total,
      data.amount.currency, receivedAt, eventKey ?? `query-${data.trade_state}-${data.transaction_id}`, data.trade_state === "REFUND", channelAmounts.parse(data.amount), isolated);
  }
}

export type { VerifiedWeChatCapture };
export type NativeQuery = { state: NativeState } | { state: "SUCCESS" | "REFUND"; capture: VerifiedWeChatCapture };
const protocolError = () => new HttpError(503, "微信支付结果待核验。");

function json<T>(raw: string, schema: z.ZodType<T>, status = 503): T {
  try { return schema.parse(JSON.parse(raw)); }
  catch { throw new HttpError(status, "微信支付报文无效。"); }
}

export class WeChatPayProvider implements PaymentProvider<NativeIntent, NativeCreation, NativeQuery, Headers, VerifiedWeChatCapture, VerifiedWeChatRefund | null> {
  private readonly transport: typeof fetch;

  constructor(readonly config: WeChatConfig, transport?: typeof fetch, private readonly now = Date.now) {
    if (transport && !config.isolated) throw new HttpError(503, "微信 HTTP fixture 只允许隔离环境。");
    const fixture = (globalThis as { __marketWeChatFixture?: typeof fetch }).__marketWeChatFixture;
    this.transport = config.isolated ? transport ?? fixture ?? (async () => { throw protocolError(); }) : transport ?? fetch;
  }

  get name() { return weChatProviderName(this.config); }

  private checkSignature(raw: string, headers: Headers) {
    const timestamp = headers.get("wechatpay-timestamp");
    const nonce = headers.get("wechatpay-nonce");
    const signature = headers.get("wechatpay-signature");
    if (headers.get("wechatpay-serial") !== this.config.publicKeyId ||
        !timestamp || !/^\d{10}$/.test(timestamp) || Math.abs(Math.floor(this.now() / 1_000) - Number(timestamp)) > signatureWindowSeconds ||
        !nonce || !/^[!-~]{1,128}$/.test(nonce) || !signature || !/^[A-Za-z0-9+/]{342}==$/.test(signature) ||
        !verify("RSA-SHA256", Buffer.from(`${timestamp}\n${nonce}\n${raw}\n`), this.config.publicKey, Buffer.from(signature, "base64"))) {
      throw new HttpError(401, "微信支付签名无效。");
    }
  }

  private async request(method: "GET" | "POST", path: string, payload?: object, billHash?: string) {
    const raw = payload ? JSON.stringify(payload) : "";
    const nonce = randomBytes(16).toString("hex");
    const timestamp = Math.floor(this.now() / 1_000);
    const signature = sign("RSA-SHA256", Buffer.from(`${method}\n${path}\n${timestamp}\n${nonce}\n${raw}\n`), this.config.merchantKey).toString("base64");
    const { merchantId, merchantSerial, publicKeyId } = this.config;
    const authorization = `WECHATPAY2-SHA256-RSA2048 mchid="${merchantId}",nonce_str="${nonce}",timestamp="${timestamp}",serial_no="${merchantSerial}",signature="${signature}"`;
    try {
      const response = await this.transport(origin + path, {
        method, headers: { authorization, "wechatpay-serial": publicKeyId, accept: "application/json",
          ...(payload ? { "content-type": "application/json" } : {}) },
        body: payload ? raw : undefined, signal: AbortSignal.timeout(5_000), redirect: "error", cache: "no-store",
      });
      if (billHash) {
        if (!response.ok || !response.body || response.redirected) throw protocolError();
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          for (let part = await reader.read(); !part.done; part = await reader.read()) {
            size += part.value.length;
            if (size > 8_388_608) { await reader.cancel(); throw protocolError(); }
            chunks.push(part.value);
          }
        } finally { reader.releaseLock(); }
        const bytes = Buffer.concat(chunks);
        if (createHash("sha1").update(bytes).digest("hex") !== billHash.toLowerCase()) throw protocolError();
        return { status: response.status, body: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
      }
      const responseBody = response.body ? await readText(new Request(origin, {
        method: "POST", body: response.body, duplex: "half",
      } as RequestInit), bodyLimit) : "";
      // Empty close responses still require an independently verified query before local cancellation.
      if (response.status !== 204 || response.headers.has("wechatpay-signature")) {
        this.checkSignature(responseBody, response.headers);
      }
      return { status: response.status, body: responseBody };
    } catch { throw protocolError(); }
  }

  private assertIdentity(data: z.infer<typeof transaction>, externalRef?: string) {
    if (data.mchid !== this.config.merchantId || data.appid !== this.config.appId ||
        (externalRef && data.out_trade_no !== externalRef) ||
        (data.trade_type !== undefined && data.trade_type !== "NATIVE")) {
      throw new HttpError(400, "微信支付订单或商户身份不匹配。");
    }
  }

  async create(intent: NativeIntent): Promise<NativeCreation> {
    const { status, body } = await this.request("POST", `${endpoint}/native`, {
      appid: this.config.appId, mchid: this.config.merchantId,
      out_trade_no: outTradeNo.parse(intent.externalRef), description: intent.description,
      time_expire: intent.expiresAt.toISOString().replace(/\.\d{3}Z$/, "+00:00"),
      notify_url: this.config.notifyUrl, amount: { total: intent.amountCents, currency: "CNY" },
    });
    if (status !== 200) throw protocolError();
    return { codeUrl: json(body, z.object({ code_url: nativeUrl })).code_url };
  }

  async query(externalRef: string): Promise<NativeQuery> {
    const path = `${endpoint}/out-trade-no/${outTradeNo.parse(externalRef)}?mchid=${this.config.merchantId}`;
    const { status, body } = await this.request("GET", path);
    if (status === 404 && json(body, z.object({ code: z.string() })).code === "ORDER_NOT_EXIST") return { state: "NOT_FOUND" };
    if (status !== 200) throw protocolError();
    const data = json(body, transaction);
    this.assertIdentity(data, externalRef);
    if (data.trade_state === "SUCCESS" || data.trade_state === "REFUND") {
      if (data.trade_type !== "NATIVE") throw protocolError();
      return { state: data.trade_state, capture: VerifiedWeChatCapture.fromVerified(data, this.config.isolated === true) };
    }
    return { state: data.trade_state };
  }

  async close(externalRef: string) {
    const path = `${endpoint}/out-trade-no/${outTradeNo.parse(externalRef)}/close`;
    const { status } = await this.request("POST", path, { mchid: this.config.merchantId });
    if (status !== 204) throw protocolError();
  }

  private decryptNotification(rawBody: string, headers: Headers) {
    this.checkSignature(rawBody, headers);
    const envelope = json(rawBody, notification, 400);
    const { nonce, associated_data, ciphertext } = envelope.resource;
    const encrypted = Buffer.from(ciphertext, "base64");
    let decrypted: string;
    try {
      if (Buffer.byteLength(nonce) !== 12 || encrypted.length <= 16) throw new Error();
      const decipher = createDecipheriv("aes-256-gcm", this.config.apiKey, Buffer.from(nonce));
      decipher.setAAD(Buffer.from(associated_data ?? ""));
      decipher.setAuthTag(encrypted.subarray(-16));
      decrypted = Buffer.concat([decipher.update(encrypted.subarray(0, -16)), decipher.final()]).toString("utf8");
    } catch { throw new HttpError(400, "微信支付通知解密失败。"); }
    return { envelope, decrypted };
  }

  async verifyNotification(rawBody: string, headers: Headers): Promise<VerifiedWeChatCapture> {
    const { envelope, decrypted } = this.decryptNotification(rawBody, headers);
    if (envelope.event_type !== "TRANSACTION.SUCCESS" || envelope.resource.original_type !== "transaction") throw new HttpError(400, "微信支付通知类型无效。");
    const data = json(decrypted, transaction, 400);
    this.assertIdentity(data);
    if (data.trade_state !== "SUCCESS" || data.trade_type !== "NATIVE") throw new HttpError(400, "微信支付通知状态无效。");
    return VerifiedWeChatCapture.fromVerified(data, this.config.isolated === true, `notify-${envelope.id}`);
  }

  async refund(intent: RefundIntent) {
    if (intent.merchantRef !== this.config.merchantId) throw new HttpError(409, "原退款商户不匹配。");
    const { status, body } = await this.request("POST", "/v3/refund/domestic/refunds", {
      transaction_id: transactionRef.parse(intent.originalExternalRef), out_refund_no: z.uuid().parse(intent.requestKey),
      notify_url: intent.notifyUrl ?? this.config.refundNotifyUrl, amount: { total: intent.amountCents, refund: intent.amountCents, currency: "CNY" },
    });
    if (status !== 200) throw protocolError();
    return this.refundResult(body, intent.requestKey);
  }

  async queryRefund(requestKey: string) {
    const { status, body } = await this.request("GET", `/v3/refund/domestic/refunds/${z.uuid().parse(requestKey)}`);
    if (status === 404 && json(body, z.object({ code: z.string() })).code === "RESOURCE_NOT_EXISTS") return null;
    if (status !== 200) throw protocolError();
    return this.refundResult(body, requestKey);
  }

  private refundResult(raw: string, key?: string, event?: string): VerifiedWeChatRefund {
    const data = json(raw, refundResponse, event ? 400 : 503);
    const state = data.refund_status ?? data.status;
    if (!state || (key && key !== data.out_refund_no) ||
        (data.mchid !== undefined && data.mchid !== this.config.merchantId) ||
        (event && (data.mchid !== this.config.merchantId || event !== `REFUND.${state}`)) ||
        (state === "SUCCESS" && !data.success_time)) throw new HttpError(400, "微信退款身份或状态无效。");
    return {
      state, merchantRef: this.config.merchantId, provider: this.name,
      requestKey: data.out_refund_no, externalRef: data.refund_id, orderRef: data.out_trade_no,
      originalExternalRef: data.transaction_id, amount: data.amount, occurredAt: data.success_time,
    };
  }

  async verifyRefundNotification(raw: string, headers: Headers) {
    const { envelope, decrypted } = this.decryptNotification(raw, headers);
    if (envelope.resource.original_type !== "refund" || !["REFUND.SUCCESS", "REFUND.CLOSED", "REFUND.ABNORMAL"].includes(envelope.event_type)) {
      throw new HttpError(400, "微信退款通知类型无效。");
    }
    return this.refundResult(decrypted, undefined, envelope.event_type);
  }

  async downloadBill(date: string, kind: "TRADE" | "BASIC" | "OPERATION" | "FEES") {
    const path = kind === "TRADE" ? `/v3/bill/tradebill?bill_date=${date}&bill_type=ALL`
      : `/v3/bill/fundflowbill?bill_date=${date}&account_type=${kind}`;
    z.iso.date().parse(date);
    const { status, body } = await this.request("GET", path);
    if (status !== 200) throw protocolError();
    const { download_url, hash_value } = json(body, z.object({
      download_url: z.url(), hash_type: z.literal("SHA1"), hash_value: z.string().regex(/^[a-f0-9]{40}$/i),
    }));
    const url = new URL(download_url);
    if (url.origin !== origin || url.pathname !== "/v3/billdownload/file" || url.username || url.password || url.hash ||
        [...url.searchParams.keys()].join() !== "token" || !url.searchParams.get("token") || url.search.length > 2048) throw protocolError();
    return { digest: hash_value.toLowerCase(), raw: (await this.request("GET", url.pathname + url.search, undefined, hash_value)).body };
  }
}
