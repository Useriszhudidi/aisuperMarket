import { betterAuth } from "better-auth";
import { prismaAdapter } from "@better-auth/prisma-adapter";
import { db } from "@/lib/db";
import { authConfig } from "./config";

export const auth = betterAuth({
  appName: "AI 超市",
  baseURL: authConfig.origin,
  secret: authConfig.secret,
  database: prismaAdapter(db, { provider: "postgresql", transaction: true }),
  emailAndPassword: {
    enabled: true,
    autoSignIn: false,
    disableSignUp: !authConfig.registrationOpen,
    minPasswordLength: 12,
    maxPasswordLength: 128,
  },
  session: { expiresIn: 8 * 60 * 60, disableSessionRefresh: true, cookieCache: { enabled: false } },
  advanced: {
    useSecureCookies: authConfig.production,
    cookiePrefix: "ai-market",
    ipAddress: { ipAddressHeaders: ["x-market-rate-ip"] },
    database: { generateId: false },
  },
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: 90,
    customRules: { "/sign-in/email": { window: 60, max: 8 }, "/sign-up/email": { window: 60, max: 5 } },
  },
  databaseHooks: {
    session: {
      create: {
        before: async (session) => {
          const user = await db.user.findUnique({ where: { id: session.userId }, select: { status: true } });
          if (user?.status !== "ACTIVE") return false;
        },
      },
    },
  },
});
