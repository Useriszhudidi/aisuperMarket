import { HttpError, readText } from "@/lib/http";
import { recordWeChatRefund } from "@/server/aftercare/refunds";
import { weChatConfig } from "@/server/payments/wechat/config";
import { WeChatPayProvider } from "@/server/payments/wechat/provider";

export async function POST(request: Request) {
  if (!weChatConfig) return new Response(null, { status: 404 });
  try {
    const notification = await new WeChatPayProvider(weChatConfig).verifyRefundNotification(await readText(request, 32_768), request.headers);
    await recordWeChatRefund(notification);
    return new Response(null, { status: 204 });
  } catch (error) {
    return Response.json({ code: "FAIL", message: "退款通知未确认" }, { status: error instanceof HttpError ? error.status : 503 });
  }
}
