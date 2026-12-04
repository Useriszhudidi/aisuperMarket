import { env } from "@/lib/env";
import { manualChannel } from "@/server/payments/config";

export const checkoutOpen = env.NODE_ENV !== "production" || manualChannel !== null;
