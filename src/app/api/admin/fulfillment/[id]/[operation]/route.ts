import { HttpError } from "@/lib/http";
import { deliveryInput, procurementInput } from "@/lib/fulfillment/validation";
import { readRecipient, recordDelivery } from "@/server/fulfillment/delivery";
import { type FulfillmentRoute, fulfillmentInput, fulfillmentRequest, privateJson } from "@/server/fulfillment/http";
import { updateProcurement } from "@/server/fulfillment/procurement";

export function POST(request: Request, context: FulfillmentRoute) {
  return fulfillmentRequest(request, context, async (actorId, id, operation) => {
    switch (operation) {
      case "procurement": return privateJson(await updateProcurement(actorId, id, await fulfillmentInput(request, procurementInput)));
      case "delivery": return privateJson(await recordDelivery(actorId, id, await fulfillmentInput(request, deliveryInput)));
      case "recipient": return privateJson(await readRecipient(actorId, id));
      default: throw new HttpError(404, "操作不存在。");
    }
  }, true);
}
