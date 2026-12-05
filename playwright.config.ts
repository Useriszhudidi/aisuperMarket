import "dotenv/config";
import { randomBytes } from "node:crypto";
import { defineConfig } from "@playwright/test";
import { localDatabase } from "./prisma/development-target";

const database = localDatabase(process.env.E2E_DATABASE_URL, /^ai_market_stage(?:03|04a|04b|05a|05b|06a|06b|07a|07b)_e2e(?:_[a-z0-9]+)?$/);
const origin = "http://127.0.0.1:3213";
const secret = randomBytes(32).toString("hex");
process.env.DATABASE_URL = database;
process.env.AUTH_BASE_URL = origin;
process.env.AUTH_SECRET = secret;

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  timeout: 45_000,
  use: {
    baseURL: origin,
    viewport: { width: 1440, height: 900 },
    launchOptions: { executablePath: process.env.CHROME_EXECUTABLE || undefined },
  },
  webServer: {
    command: "pnpm dev --hostname 127.0.0.1 --port 3213",
    url: `${origin}/api/health`,
    env: { DATABASE_URL: database, AUTH_BASE_URL: origin, AUTH_SECRET: secret, NODE_ENV: "development", PAYMENT_PROVIDER: "mock",
      FULFILLMENT_ACTIVE_KEY: "e2e", FULFILLMENT_KEYS: JSON.stringify({ e2e: randomBytes(32).toString("hex") }) },
    timeout: 60_000,
  },
});
