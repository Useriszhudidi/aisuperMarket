import "dotenv/config";
import { pathToFileURL } from "node:url";
import { randomBytes } from "node:crypto";
import { defineConfig } from "@playwright/test";
import { weChatFixtureEnv } from "./tests/fixtures/wechat-gateway";
import { localDatabase } from "./prisma/development-target";

const database = localDatabase(process.env.E2E_DATABASE_URL, /^ai_market_stage(?:03|04a|04b|05a|05b|06a|06b|07a|07b|08a|08b)_e2e(?:_[a-z0-9]+)?$/);
const origin = "http://127.0.0.1:3213";
const secret = randomBytes(32).toString("hex");
const native = process.env.WECHAT_E2E === "1";
const nativeFixture = native
  ? JSON.parse(process.env.WECHAT_E2E_FIXTURE ?? JSON.stringify(weChatFixtureEnv())) as ReturnType<typeof weChatFixtureEnv>
  : {};
if (native) process.env.WECHAT_E2E_FIXTURE = JSON.stringify(nativeFixture);
const transport = pathToFileURL(`${process.cwd()}/tests/fixtures/wechat-browser.preload.mjs`).href;
process.env.DATABASE_URL = database;
process.env.AUTH_BASE_URL = origin;
process.env.AUTH_SECRET = secret;

export default defineConfig({
  testDir: "./tests/e2e",
  testIgnore: native ? undefined : ["stage08a-wechat.spec.ts", "stage08b-wechat.spec.ts"],
  testMatch: native ? ["stage08a-wechat.spec.ts", "stage08b-wechat.spec.ts"] : undefined,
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
    env: { DATABASE_URL: database, AUTH_BASE_URL: origin, AUTH_SECRET: secret, NODE_ENV: "development", PAYMENT_PROVIDER: native ? "wechat" : "mock",
      ...(native ? { ...nativeFixture, WECHAT_PAY_ISOLATED: "1", NODE_OPTIONS: `--import=${transport}` } : {}),
      FULFILLMENT_ACTIVE_KEY: "e2e", FULFILLMENT_KEYS: JSON.stringify({ e2e: randomBytes(32).toString("hex") }) },
    timeout: 60_000,
  },
});
