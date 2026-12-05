import { weChatGateway } from "./wechat-gateway.ts";

const fetchOriginal = globalThis.fetch;
const gateway = weChatGateway(process.env);
gateway.faults.autoPay = true;

globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.origin === "https://api.mch.weixin.qq.com") return gateway.transport(url, init);
  return fetchOriginal(input, init);
};
