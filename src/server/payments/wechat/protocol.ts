import { z } from "zod";

const cents = z.number().int().min(0).max(2147483647);
export const channelAmounts = z.object({
  total: cents.positive(), payer_total: cents.optional(), refund: cents.optional(), payer_refund: cents.optional(),
  settlement_total: cents.optional(), settlement_refund: cents.optional(), discount_refund: cents.optional(), refund_fee: cents.optional(),
});

export type ChannelAmounts = z.infer<typeof channelAmounts>;
const state = z.enum(["SUCCESS", "PROCESSING", "CLOSED", "ABNORMAL"]);
export const refundResponse = z.object({
  mchid: z.string().optional(), out_refund_no: z.uuid(), refund_id: z.string().regex(/^\d{1,64}$/),
  out_trade_no: z.string().regex(/^[A-Za-z0-9_-]{6,32}$/), transaction_id: z.string().regex(/^\d{1,32}$/),
  status: state.optional(), refund_status: state.optional(), success_time: z.iso.datetime({ offset: true }).optional(),
  amount: channelAmounts.extend({ refund: cents.positive(), currency: z.string().regex(/^[A-Z]{3}$/).optional() }),
});

export type VerifiedWeChatRefund = {
  state: z.infer<typeof state>;
  merchantRef: string;
  provider: "wechat" | "wechat_test";
  requestKey: string;
  externalRef: string;
  orderRef: string;
  originalExternalRef: string;
  amount: z.infer<typeof refundResponse>["amount"];
  occurredAt?: string;
};

export function paymentSettlement(amounts: ChannelAmounts) {
  if (amounts.settlement_total !== undefined && amounts.settlement_total > amounts.total) return null;
  if (amounts.payer_total === undefined || amounts.payer_total !== amounts.total ||
      (amounts.settlement_total !== undefined && amounts.settlement_total !== amounts.total)) return null;
  return amounts.total;
}
