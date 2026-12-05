import { acceptQuoteInput } from "@/lib/demands/contract";
import { HttpError } from "@/lib/http";
import { acceptQuote, rejectQuote } from "@/server/demands/quotes";
import { fulfillmentInput, fulfillmentRequest, privateJson, type FulfillmentRoute } from "@/server/fulfillment/http";

export async function POST(request: Request, context: FulfillmentRoute) {
  return fulfillmentRequest(request, context, async (actor, id, operation) => {
    if (operation === "accept") return privateJson(await acceptQuote(actor, id, await fulfillmentInput(request, acceptQuoteInput)));
    if (operation === "reject") return privateJson(await rejectQuote(actor, id));
    throw new HttpError(404, "该报价操作不存在。");
  });
}
