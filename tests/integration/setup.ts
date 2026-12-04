import "dotenv/config";
import { localDatabase } from "../../prisma/development-target";

process.env.DATABASE_URL = localDatabase(process.env.TEST_DATABASE_URL, /^ai_market_stage(?:03|04a)_test(?:_[a-z0-9]+)?$/);
process.env.AUTH_BASE_URL = "http://127.0.0.1:3212";
