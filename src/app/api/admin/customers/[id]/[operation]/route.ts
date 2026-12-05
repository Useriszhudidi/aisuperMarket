import { HttpError } from "@/lib/http";
import { fulfillmentInput, fulfillmentRequest, privateJson, type FulfillmentRoute } from "@/server/fulfillment/http";
import { followupInput, recordCustomerFollowup } from "@/server/operations/customers";

export async function POST(request: Request, context: FulfillmentRoute) {
  return fulfillmentRequest(request, context, async (actor, id, operation) => {
    if (operation !== "followup") throw new HttpError(404, "该客户操作不存在。");
    return privateJson(await recordCustomerFollowup(actor, id, await fulfillmentInput(request, followupInput)), 201);
  }, true);
}
