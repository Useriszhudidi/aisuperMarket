import { randomBytes } from "node:crypto";
import { z } from "zod";

const production = process.env.NODE_ENV === "production";

const origin = z.string().url().refine((value) => {
  const url = new URL(value);
  return url.origin === value && (url.protocol === "https:" || (!production && url.protocol === "http:"));
}, "AUTH_BASE_URL 必须是站点来源，生产使用 HTTPS").parse(process.env.AUTH_BASE_URL || (production ? undefined : "http://localhost:3000"));

const development =
  globalThis as typeof globalThis & { marketAuthDevelopmentSecret?: string };
const secret = z.string().min(32, "AUTH_SECRET 至少 32 个字符").parse(
  process.env.AUTH_SECRET || (production ? undefined : (development.marketAuthDevelopmentSecret ??= randomBytes(32).toString("hex"))),
);

export const authConfig = {
  origin,
  secret,
  production,
  registrationOpen: !production,
  proxyHeader: process.env.AUTH_PROXY_IP_HEADER === "x-market-client-ip" ? "x-market-client-ip" : undefined,
};
