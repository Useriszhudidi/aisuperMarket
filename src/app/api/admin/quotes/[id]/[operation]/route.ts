import { HttpError } from "@/lib/http";
import { publishQuote, withdrawQuote } from "@/server/demands/quotes";
import { fulfillmentRequest, privateJson, type FulfillmentRoute } from "@/server/fulfillment/http";

export async function POST(request: Request, context: FulfillmentRoute) {
  return fulfillmentRequest(request, context, async (actor, id, operation) => {
    if (operation === "send") return privateJson(await publishQuote(actor, id));
    if (operation === "withdraw") return privateJson(await withdrawQuote(actor, id));
    throw new HttpError(404, "该报价操作不存在。");
  }, true);
}
