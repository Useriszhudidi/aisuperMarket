import { authConfig } from "@/lib/auth/config";
import { getViewer } from "@/lib/auth/viewer";
import { assertOrigin, HttpError, readJson } from "@/lib/http";
import { checkoutInput } from "@/lib/orders/validation";
import { assertCheckoutOpen } from "@/server/orders/checkout";
import { submitOrder } from "@/server/orders/write";

export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    assertOrigin(request, authConfig.origin);
    assertCheckoutOpen();
    const viewer = await getViewer(request.headers);
    if (!viewer) throw new HttpError(401, "请先登录。");
    const input = checkoutInput.safeParse(await readJson(request, 2048));
    if (!input.success) throw new HttpError(400, "请核对结账内容并确认条款。");
    const { id, replayed } = await submitOrder(viewer.id, input.data);
    return Response.json({ id }, { status: replayed ? 200 : 201, headers });
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status, headers });
    return Response.json({ error: "暂时无法提交订单，请使用同一次提交重试。" }, { status: 503, headers });
  }
}
