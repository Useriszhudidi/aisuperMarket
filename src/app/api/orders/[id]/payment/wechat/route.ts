import { authConfig } from "@/lib/auth/config";
import { getViewer } from "@/lib/auth/viewer";
import { assertOrigin, HttpError } from "@/lib/http";
import { orderReference } from "@/lib/orders/validation";
import { reconcileWeChatOrder } from "@/server/payments/wechat/lifecycle";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    assertOrigin(request, authConfig.origin);
    const viewer = await getViewer(request.headers);
    if (!viewer) throw new HttpError(401, "请先登录。");
    const input = orderReference.safeParse((await context.params).id);
    if (!input.success) throw new HttpError(404, "订单不存在。");
    const action = new URL(request.url).searchParams.get("action");
    if (action !== "start" && action !== "check") throw new HttpError(400, "付款操作无效。");
    await reconcileWeChatOrder(input.data, { kind: action, buyerId: viewer.id });
    return new Response(null, { status: 204, headers });
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status, headers });
    return Response.json({ error: "暂时无法核验付款，请稍后查询订单。" }, { status: 503, headers });
  }
}
