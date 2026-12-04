import { HttpError } from "@/lib/http";
import { acceptInput, recipientInput, refundRequestInput } from "@/lib/fulfillment/validation";
import { acceptDelivery, readDeliverySecret, requestRefundReview, saveRecipient } from "@/server/fulfillment/delivery";
import { type FulfillmentRoute, fulfillmentInput, fulfillmentRequest, privateHeaders, privateJson } from "@/server/fulfillment/http";

export function POST(request: Request, context: FulfillmentRoute) {
  return fulfillmentRequest(request, context, async (actorId, id, operation) => {
    switch (operation) {
      case "accept": return privateJson(await acceptDelivery(actorId, id, (await fulfillmentInput(request, acceptInput)).versionId));
      case "recipient": return privateJson(await saveRecipient(actorId, id, await fulfillmentInput(request, recipientInput)));
      case "refund-request": return privateJson(await requestRefundReview(actorId, id, await fulfillmentInput(request, refundRequestInput)));
      case "material": {
        const protectedValue = await readDeliverySecret(actorId, id, (await fulfillmentInput(request, acceptInput)).versionId);
        const headers = new Headers({ ...privateHeaders, "Content-Type": "text/plain; charset=utf-8" });
        if (protectedValue.kind === "DIGITAL_MATERIAL") headers.set("Content-Disposition", 'attachment; filename="delivery-material.txt"');
        return new Response(protectedValue.value, { headers });
      }
      default: throw new HttpError(404, "操作不存在。");
    }
  });
}
