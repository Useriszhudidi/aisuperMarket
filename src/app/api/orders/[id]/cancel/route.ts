import { authConfig } from "@/lib/auth/config";
import { getViewer } from "@/lib/auth/viewer";
import { assertOrigin, HttpError } from "@/lib/http";
import { orderReference } from "@/lib/orders/validation";
import { cancelOrder } from "@/server/orders/write";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    assertOrigin(request, authConfig.origin);
    const viewer = await getViewer(request.headers);
    if (!viewer) throw new HttpError(401, "请先登录。");
    const input = orderReference.safeParse((await context.params).id);
    if (!input.success) throw new HttpError(404, "订单不存在。");
    return Response.json(await cancelOrder(viewer.id, input.data), { headers });
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status, headers });
    return Response.json({ error: "暂时无法取消订单，请稍后重试。" }, { status: 503, headers });
  }
}
