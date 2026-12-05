import { customerDemandInput, demandsAction } from "@/lib/demands/contract";
import { HttpError } from "@/lib/http";
import { changeDemand, createDemand } from "@/server/demands/write";
import { fulfillmentInput, fulfillmentRequest, privateJson, type FulfillmentRoute } from "@/server/fulfillment/http";
import { limitGuide } from "@/server/guide/quota";

export async function POST(request: Request, context: FulfillmentRoute) {
  return fulfillmentRequest(request, context, async (actor, id, operation) => {
    if (id === "new" && operation === "create") {
      const input = await fulfillmentInput(request, customerDemandInput);
      await limitGuide(request.headers, actor, "demand");
      return privateJson(await createDemand(actor, input), 201);
    }
    if (operation === "action") return privateJson(await changeDemand(actor, id, await fulfillmentInput(request, demandsAction), false));
    throw new HttpError(404, "该需求操作不存在。");
  });
}
