import { createHmac, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { Prisma } from "@prisma/client";
import { authConfig } from "@/lib/auth/config";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";

const minute = 60_000;
const day = 86_400_000;
const keyFor = (subject: string) => createHmac("sha256", authConfig.secret).update(`guide:${subject}`).digest("hex");

function anonymousSubject(headers: Headers) {
  const header = authConfig.proxyHeader ? headers.get(authConfig.proxyHeader) : null;
  return header && isIP(header) ? `anonymous:${header}` : "anonymous:shared";
}

class QuotaDenied extends Error {}

async function consume(tx: Prisma.TransactionClient, key: string, cap: number, span: number, now: number) {
  const start = BigInt(Math.floor(now / span) * span);
  const rows = await tx.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimit" ("id", "key", "count", "lastRequest") VALUES (${randomUUID()}, ${key}, 1, ${start})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."lastRequest" < ${start} THEN 1 ELSE "RateLimit"."count" + 1 END,
      "lastRequest" = GREATEST("RateLimit"."lastRequest", ${start})
    WHERE "RateLimit"."lastRequest" < ${start} OR "RateLimit"."count" < ${cap}
    RETURNING "count"
  `;
  if (!rows.length) throw new QuotaDenied();
}

export async function limitGuide(headers: Headers, buyerId?: string, operation: "recommend" | "demand" = "recommend", now = Date.now()) {
  const subject = keyFor(buyerId ? `buyer:${buyerId}` : anonymousSubject(headers));
  try {
    await db.$transaction(async (tx) => {
      await consume(tx, `guide:${operation}:global`, operation === "recommend" ? 180 : 60, minute, now);
      await consume(tx, `guide:${operation}:${subject}`, operation === "demand" ? 5 : buyerId ? 30 : 8, minute, now);
    });
  } catch (error) {
    if (error instanceof QuotaDenied) throw new HttpError(429, "请求较频繁，请稍后再试。");
    throw error;
  }
}

export async function reserveModel(buyerId: string, now = Date.now()) {
  try {
    const slot = await db.$transaction(async (tx) => {
      await consume(tx, "guide:model:daily:global", 60, day, now);
      await consume(tx, `guide:model:daily:${keyFor(buyerId)}`, 6, day, now);
      for (const n of [1, 2]) {
        const key = `guide:model:slot:${n}`;
        const [lease] = await tx.$queryRaw<{ count: number }[]>`
          INSERT INTO "RateLimit" ("id", "key", "count", "lastRequest") VALUES (${randomUUID()}, ${key}, 1, ${BigInt(now + 30_000)})
          ON CONFLICT ("key") DO UPDATE SET "count" = "RateLimit"."count" + 1, "lastRequest" = EXCLUDED."lastRequest"
          WHERE "RateLimit"."lastRequest" <= ${BigInt(now)}
          RETURNING "count"
        `;
        if (lease) return { key, count: lease.count };
      }
      throw new QuotaDenied();
    });
    return async () => { await db.rateLimit.updateMany({ where: slot, data: { lastRequest: BigInt(0) } }); };
  } catch (error) {
    if (error instanceof QuotaDenied) return undefined;
    throw error;
  }
}
