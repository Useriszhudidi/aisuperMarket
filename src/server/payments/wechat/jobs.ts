import { randomUUID } from "node:crypto";
import { HttpError } from "@/lib/http";
import { db } from "@/lib/db";
import type { WeChatPayProvider } from "./provider";

export function weChatJobKey(provider: WeChatPayProvider, category: string) {
  return `${provider.name}:${provider.config.merchantId}:${category}`;
}

export async function runWeChatJob(key: string, run: () => Promise<number>, options?: { review: boolean; limit: number }) {
  const prior = await db.weChatJobRun.upsert({ where: { key }, update: {}, create: { key } });
  if (options && !options.review && (prior.attempts >= options.limit || (prior.nextAttemptAt && prior.nextAttemptAt > new Date()))) {
    throw new HttpError(409, "账单核查处于退避或已转人工核查。");
  }
  const now = new Date();
  const token = randomUUID();
  const acquired = await db.weChatJobRun.updateMany({
    where: { key, OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
    data: { leaseToken: token, leaseUntil: new Date(+now + 240_000) },
  });
  if (!acquired.count) return null;
  try {
    const pending = await run();
    await db.weChatJobRun.updateMany({ where: { key, leaseToken: token },
      data: { pending, lastSuccess: new Date(), failure: null, attempts: 0, nextAttemptAt: null, leaseToken: null, leaseUntil: null } });
    return pending;
  } catch (error) {
    await db.weChatJobRun.updateMany({ where: { key, leaseToken: token }, data: {
      lastFailure: new Date(), attempts: { increment: 1 },
      nextAttemptAt: options ? new Date(Date.now() + Math.min(3_600_000, 60_000 * 2 ** Math.min(prior.attempts, 6))) : null,
      failure: "待核查 · 接口、权限、账单完整性或数据库异常", leaseToken: null, leaseUntil: null,
    } });
    throw error;
  }
}
