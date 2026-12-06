import { randomBytes } from "node:crypto";
import "dotenv/config";
import { localDatabase } from "../../prisma/development-target";

process.env.DATABASE_URL = localDatabase(process.env.TEST_DATABASE_URL, /^ai_market_stage(?:03|04a|04b|05a|05b|06a|06b|07a|07b|08a|08b)_test(?:_[a-z0-9]+)?$/);
process.env.AUTH_BASE_URL = "http://127.0.0.1:3212";

process.env.PAYMENT_PROVIDER = "mock";

process.env.FULFILLMENT_ACTIVE_KEY = "test";
process.env.FULFILLMENT_KEYS = JSON.stringify({ test: randomBytes(32).toString("hex") });
