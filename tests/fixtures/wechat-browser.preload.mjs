import { weChatGateway } from "./wechat-gateway.ts";

if (process.env.NODE_ENV === "production" || process.env.WECHAT_PAY_ISOLATED !== "1") {
  throw new Error("WeChat fixture requires a non-production isolated process");
}
const gateway = weChatGateway(process.env);
gateway.faults.autoPay = true;
gateway.faults.autoRefund = true;
globalThis.__marketWeChatFixture = gateway.transport;
