import type { z } from "zod";
import type { personalDemandInput } from "@/lib/guide/contract";
import { analyzeIntent, instructionRisk, privacyRisk } from "@/lib/guide/rules";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";

export async function submitPersonalDemand(buyerId: string, input: z.infer<typeof personalDemandInput>) {
  if (privacyRisk(input.intent) || instructionRisk(input.intent)) throw new HttpError(400, "请移除联系方式、凭证或其他敏感信息后再提交。");
  const analysis = analyzeIntent(input);
  const terms = {
    description: input.intent,
    budgetCents: analysis.budgetCents,
    scenario: analysis.scenarios[0] ?? null,
    deliveryKind: analysis.deliveryKind,
    restrictions: [...analysis.restrictions].sort(),
  };
  const key = { buyerId, requestId: input.requestId };
  const row = await db.guideDemand.upsert({
    where: { buyerId_requestId: key }, create: { ...key, ...terms }, update: {},
    select: { id: true, description: true, budgetCents: true, scenario: true, deliveryKind: true, restrictions: true },
  });
  if (row.description !== terms.description || row.budgetCents !== terms.budgetCents ||
      row.scenario !== terms.scenario || row.deliveryKind !== terms.deliveryKind || row.restrictions.join() !== terms.restrictions.join()) throw new HttpError(409, "该需求编号已使用，请重新填写。");
  return { id: row.id };
}
