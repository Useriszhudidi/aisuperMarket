import { authConfig } from "@/lib/auth/config";
import { getViewer } from "@/lib/auth/viewer";
import { HttpError, assertOrigin } from "@/lib/http";
import { orderReference } from "@/lib/orders/validation";
import { assertMockEnabled } from "@/server/payments/mock";
import { simulateOrderPayment } from "@/server/payments/settlement";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertMockEnabled();
    assertOrigin(request, authConfig.origin);
    const viewer = await getViewer(request.headers);
    if (!viewer) throw new HttpError(401, "请先登录。");
    const id = orderReference.safeParse((await context.params).id);
    if (!id.success) throw new HttpError(404, "订单不存在。");
    return Response.json(await simulateOrderPayment(viewer.id, id.data));
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "结果暂未确认，请查询订单状态。" }, { status: 503 });
  }
}
