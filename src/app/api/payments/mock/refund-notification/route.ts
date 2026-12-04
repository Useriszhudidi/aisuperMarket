import { HttpError, readText } from "@/lib/http";
import { receiveMockRefund } from "@/server/aftercare/refunds";
import { privateJson } from "@/server/fulfillment/http";
import { assertMockEnabled } from "@/server/payments/mock";

export async function POST(request: Request) {
  try {
    assertMockEnabled();
    return privateJson(await receiveMockRefund(await readText(request, 8192), request.headers.get("x-mock-refund-signature")));
  } catch (error) {
    return privateJson({ error: error instanceof HttpError ? error.message : "退款核验暂不可用。" }, error instanceof HttpError ? error.status : 503);
  }
}
