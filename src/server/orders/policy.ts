import { env } from "@/lib/env";
import { manualChannel } from "@/server/payments/config";

import { weChatCheckoutOpen } from "@/server/payments/wechat/config";

export const checkoutOpen = env.PAYMENT_PROVIDER === "wechat" ? weChatCheckoutOpen
  : env.NODE_ENV !== "production" || manualChannel !== null;
