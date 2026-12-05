import { createCipheriv, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";

export function weChatFixtureEnv() {
  const keys = () => generateKeyPairSync("rsa", {
    modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const merchant = keys();
  const gateway = keys();
  return {
    WECHAT_PAY_LIVE_APPROVAL_REF: "isolated-local-contract",
    WECHAT_PAY_MCHID: "1900000000", WECHAT_PAY_APPID: "wx0123456789abcdef",
    WECHAT_PAY_MERCHANT_SERIAL: randomBytes(20).toString("hex").toUpperCase(),
    WECHAT_PAY_MERCHANT_PRIVATE_KEY: merchant.privateKey,
    WECHAT_PAY_PUBLIC_KEY: gateway.publicKey, WECHAT_PAY_PUBLIC_KEY_ID: "PUB_KEY_ID_0000000000000000000001",
    WECHAT_PAY_API_V3_KEY: randomBytes(16).toString("hex"),
    WECHAT_PAY_NOTIFY_URL: "https://merchant.example.test/api/payments/wechat/notification",
    WECHAT_PAY_REFUND_NOTIFY_URL: "https://merchant.example.test/api/payments/wechat/refund-notification",
    TEST_WECHAT_GATEWAY_PRIVATE_KEY: gateway.privateKey,
  };
}

type Config = ReturnType<typeof weChatFixtureEnv>;
type Trade = { out_trade_no: string; description: string; time_expire: string; amount: { total: number; currency: string } };
type State = "NOTPAY" | "CLOSED" | "SUCCESS" | "USERPAYING" | "REFUND";
type GatewayRow = { trade: Trade; state: State; transactionId: string; receivedAt?: string };

export function weChatGateway(settings: Config, clock = Date.now) {
  const key = createPrivateKey(settings.TEST_WECHAT_GATEWAY_PRIVATE_KEY);
  const merchantPublic = createPublicKey(createPrivateKey(settings.WECHAT_PAY_MERCHANT_PRIVATE_KEY));
  const rows = new Map<string, GatewayRow>();
  const requests: { method: string; path: string; number: string }[] = [];
  const faults: {
    create?: "timeout-after" | "timeout-before" | "bad-signature"; query?: "timeout" | "bad-signature" | "bad-identity";
    close?: "timeout-after" | "timeout-before" | "capture-during"; autoPay?: boolean;
  } = {};
  const url = "weixin://wxpay/bizpayurl?pr=isolated-contract-fixture";

  const signedHeaders = (raw: string, timestamp = Math.floor(clock() / 1000)) => {
    const nonce = randomBytes(12).toString("hex");
    return new Headers({
      "Wechatpay-Timestamp": String(timestamp), "Wechatpay-Nonce": nonce,
      "Wechatpay-Serial": settings.WECHAT_PAY_PUBLIC_KEY_ID,
      "Wechatpay-Signature": sign("RSA-SHA256", Buffer.from(`${timestamp}\n${nonce}\n${raw}\n`), key).toString("base64"),
    });
  };
  const reply = (payload: object, status = 200, invalid = false) => {
    const raw = JSON.stringify(payload);
    return new Response(raw, { status, headers: signedHeaders(invalid ? raw + " " : raw) });
  };
  const capture = (number: string, receivedAt = new Date(clock()).toISOString()) => {
    const row = rows.get(number);
    if (!row || row.state === "CLOSED") throw new Error("Fixture trade unavailable");
    row.state = "SUCCESS";
    row.receivedAt = receivedAt;
  };
  const tradeStatus = (row: GatewayRow) => ({
    appid: settings.WECHAT_PAY_APPID, mchid: settings.WECHAT_PAY_MCHID, trade_type: "NATIVE",
    out_trade_no: row.trade.out_trade_no, trade_state: row.state, transaction_id: row.transactionId,
    success_time: row.receivedAt, amount: row.trade.amount,
  });
  const notification = (number: string, overrides: Record<string, unknown> = {}, eventId = randomBytes(12).toString("hex")) => {
    const row = rows.get(number);
    if (!row) throw new Error("Fixture trade missing");
    const nonce = randomBytes(6).toString("hex");
    const associated = "transaction";
    const cipher = createCipheriv("aes-256-gcm", Buffer.from(settings.WECHAT_PAY_API_V3_KEY), Buffer.from(nonce));
    cipher.setAAD(Buffer.from(associated));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify({ ...tradeStatus(row), ...overrides })), cipher.final(), cipher.getAuthTag()]);
    const raw = JSON.stringify({
      id: eventId, create_time: new Date(clock()).toISOString(), event_type: "TRANSACTION.SUCCESS", resource_type: "encrypt-resource",
      resource: { algorithm: "AEAD_AES_256_GCM", original_type: "transaction",
        ciphertext: encrypted.toString("base64"), nonce, associated_data: associated },
    });
    return { raw, headers: signedHeaders(raw), activity: tradeStatus(row) };
  };

  const transport: typeof fetch = async (input, init) => {
    const address = new URL(String(input));
    if (address.origin !== "https://api.mch.weixin.qq.com") throw new Error("Unexpected fixture host");
    const headers = new Headers(init?.headers);
    const raw = String(init?.body ?? "");
    const method = init?.method ?? "GET";
    const path = address.pathname + address.search;
    const authorization = headers.get("authorization") ?? "";
    const fields = Object.fromEntries([...authorization.matchAll(/(\w+)="([^"]+)"/g)].map((match) => [match[1], match[2]]));
    if (!authorization.startsWith("WECHATPAY2-SHA256-RSA2048 ") || fields.mchid !== settings.WECHAT_PAY_MCHID ||
        fields.serial_no !== settings.WECHAT_PAY_MERCHANT_SERIAL || headers.get("wechatpay-serial") !== settings.WECHAT_PAY_PUBLIC_KEY_ID ||
        !verify("RSA-SHA256", Buffer.from(`${method}\n${path}\n${fields.timestamp}\n${fields.nonce_str}\n${raw}\n`), merchantPublic, Buffer.from(fields.signature ?? "", "base64"))) {
      throw new Error("Fixture rejected merchant request signature");
    }
    if (method === "POST" && address.pathname === "/v3/pay/transactions/native") {
      const trade = JSON.parse(raw) as Trade & { appid: string; mchid: string; notify_url: string };
      const number = trade.out_trade_no;
      requests.push({ method, path, number });
      if (trade.appid !== settings.WECHAT_PAY_APPID || trade.mchid !== settings.WECHAT_PAY_MCHID ||
          trade.notify_url !== settings.WECHAT_PAY_NOTIFY_URL || trade.amount.currency !== "CNY") throw new Error("Fixture rejected create schema");
      if (faults.create === "timeout-before") throw new Error("Isolated transport timeout");
      const first = rows.get(number);
      if (first && JSON.stringify(first.trade) !== JSON.stringify(trade)) throw new Error("A retried trade changed its terms");
      if (!first) rows.set(number, { trade, state: "NOTPAY", transactionId: String(BigInt("0x" + randomBytes(10).toString("hex"))) });
      if (faults.create === "timeout-after") throw new Error("Isolated transport timeout");
      return reply({ code_url: url }, 200, faults.create === "bad-signature");
    }
    const match = /^\/v3\/pay\/transactions\/out-trade-no\/([\w-]+)(\/close)?$/.exec(address.pathname);
    if (!match) throw new Error("Unexpected fixture endpoint");
    const number = match[1];
    requests.push({ method, path, number });
    const row = rows.get(number);
    if (method === "GET") {
      if (address.searchParams.get("mchid") !== settings.WECHAT_PAY_MCHID) throw new Error("Fixture rejected query merchant");
      if (faults.query === "timeout") throw new Error("Isolated transport timeout");
      if (!row) return reply({ code: "ORDER_NOT_EXIST" }, 404, faults.query === "bad-signature");
      if (faults.autoPay && row.state === "NOTPAY") capture(number);
      const body = tradeStatus(row);
      return reply(faults.query === "bad-identity" ? { ...body, appid: "wx1111111111111111" } : body, 200, faults.query === "bad-signature");
    }
    if (method !== "POST" || match[2] !== "/close" || JSON.parse(raw).mchid !== settings.WECHAT_PAY_MCHID) throw new Error("Fixture rejected close request");
    if (faults.close === "capture-during" && row?.state === "NOTPAY") capture(number);
    if (!row || row.state !== "NOTPAY") return reply({ code: "ORDER_PAID" }, 400);
    if (faults.close === "timeout-before") throw new Error("Isolated transport timeout");
    row.state = "CLOSED";
    if (faults.close === "timeout-after") throw new Error("Isolated transport timeout");
    return new Response(null, { status: 204 });
  };

  return { transport, capture, notification, signedHeaders, requests, rows, faults, url };
}
