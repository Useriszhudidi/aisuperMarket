import { demandsAction, manualDemandInput, quoteDraftInput } from "@/lib/demands/contract";
import { HttpError } from "@/lib/http";
import { createQuoteDraft } from "@/server/demands/quotes";
import { changeDemand, createManualDemand } from "@/server/demands/write";
import { fulfillmentInput, fulfillmentRequest, privateJson, type FulfillmentRoute } from "@/server/fulfillment/http";

export async function POST(request: Request, context: FulfillmentRoute) {
  return fulfillmentRequest(request, context, async (actor, id, operation) => {
    if (id === "new" && operation === "create") return privateJson(await createManualDemand(actor, await fulfillmentInput(request, manualDemandInput)), 201);
    if (operation === "action") return privateJson(await changeDemand(actor, id, await fulfillmentInput(request, demandsAction), true));
    if (operation === "quote") return privateJson(await createQuoteDraft(actor, id, await fulfillmentInput(request, quoteDraftInput)), 201);
    throw new HttpError(404, "该需求操作不存在。");
  }, true);
}
