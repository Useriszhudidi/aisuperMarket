import { env } from "@/lib/env";

// Stage 04A only opens local order creation. A verified production channel belongs to 04B.
export const checkoutOpen = env.NODE_ENV !== "production";
