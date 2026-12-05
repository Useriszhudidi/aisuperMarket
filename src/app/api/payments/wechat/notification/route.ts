import { HttpError, readText } from "@/lib/http";
import { settleWeChatCapture } from "@/server/payments/settlement";
import { weChatConfig } from "@/server/payments/wechat/config";
import { WeChatPayProvider } from "@/server/payments/wechat/provider";

export async function POST(request: Request) {
  if (!weChatConfig) return new Response(null, { status: 404 });
  try {
    const capture = await new WeChatPayProvider(weChatConfig).verifyNotification(await readText(request, 32_768), request.headers);
    await settleWeChatCapture(capture);
    return new Response(null, { status: 204 });
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 503;
    return Response.json({ code: "FAIL", message: "通知未确认" }, { status });
  }
}
