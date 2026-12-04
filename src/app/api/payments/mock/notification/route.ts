import { HttpError, readText } from "@/lib/http";
import { assertMockEnabled } from "@/server/payments/mock";
import { receiveMockNotification } from "@/server/payments/settlement";

export async function POST(request: Request) {
  try {
    assertMockEnabled();
    const result = await receiveMockNotification(await readText(request, 8192), request.headers.get("x-mock-signature"));
    return Response.json(result);
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "通知暂未处理，请查询原流水。" }, { status: 503 });
  }
}
