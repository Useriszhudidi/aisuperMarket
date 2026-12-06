import { confirmPurchaseFunding, fundingInput } from "@/server/fulfillment/funding";
import { billReviewInput, reviewBillDifference } from "@/server/payments/wechat/reconciliation";
import { HttpError } from "@/lib/http";
import { abnormalInput, feeInput, financeAction, financeLedgerInput, supportAction } from "@/lib/aftercare/validation";
import { recordAbnormalReview, recordPaymentFee, recordSupplierRecovery } from "@/server/aftercare/ledger";
import { updateSupport } from "@/server/aftercare/support";
import { decideRefund, executeRefund, queryChannelRefund, verifyManualRefund } from "@/server/aftercare/refunds";
import { type FulfillmentRoute, fulfillmentInput, fulfillmentRequest, privateJson } from "@/server/fulfillment/http";
import { canOperateFulfillment } from "@/server/fulfillment/transaction";
import { canManageFunds } from "@/server/payments/config";

export function POST(request: Request, context: FulfillmentRoute) {
  return fulfillmentRequest(request, context, async (actorId, id, operation) => {
    switch (operation) {
      case "bill-review": return privateJson(await reviewBillDifference(actorId, id, await fulfillmentInput(request, billReviewInput)));
      case "funding": return privateJson(await confirmPurchaseFunding(actorId, id, await fulfillmentInput(request, fundingInput)));
      case "support": return privateJson(await updateSupport(actorId, id, true, await fulfillmentInput(request, supportAction)));
      case "recovery": return privateJson(await recordSupplierRecovery(actorId, id, await fulfillmentInput(request, financeLedgerInput)));
      case "fee": return privateJson(await recordPaymentFee(actorId, id, await fulfillmentInput(request, feeInput)));
      case "exception": return privateJson(await recordAbnormalReview(actorId, id, await fulfillmentInput(request, abnormalInput)));
      case "refund": {
        const input = await fulfillmentInput(request, financeAction);
        switch (input.action) {
          case "approve":
          case "reject":
          case "suggest": return privateJson(await decideRefund(actorId, id, input));
          case "execute": return privateJson(await executeRefund(actorId, id, input.requestKey));
          case "query": return privateJson(await queryChannelRefund(actorId, id));
          case "verify": return privateJson(await verifyManualRefund(actorId, id, input.observation, input.evidenceRef));
        }
      }
      default: throw new HttpError(404, "操作不存在。");
    }
  }, (role, actorId, operation) => operation === "support" ? canOperateFulfillment(role)
    : operation === "refund" ? canOperateFulfillment(role) || canManageFunds(role, actorId) : canManageFunds(role, actorId));
}
