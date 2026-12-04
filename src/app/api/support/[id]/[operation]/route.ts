import { HttpError } from "@/lib/http";
import { supportAction, supportCreate } from "@/lib/aftercare/validation";
import { withdrawRefund } from "@/server/aftercare/refunds";
import { createSupport, updateSupport } from "@/server/aftercare/support";
import { type FulfillmentRoute, fulfillmentInput, fulfillmentRequest, privateJson } from "@/server/fulfillment/http";

export function POST(request: Request, context: FulfillmentRoute) {
  return fulfillmentRequest(request, context, async (actorId, id, operation) => {
    switch (operation) {
      case "create":
        if (id !== "new") throw new HttpError(404, "操作不存在。");
        return privateJson(await createSupport(actorId, await fulfillmentInput(request, supportCreate)));
      case "action": return privateJson(await updateSupport(actorId, id, false, await fulfillmentInput(request, supportAction)));
      case "withdraw": return privateJson(await withdrawRefund(actorId, id));
      default: throw new HttpError(404, "操作不存在。");
    }
  });
}
