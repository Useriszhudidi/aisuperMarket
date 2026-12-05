import type { z } from "zod";
import type { personalDemandInput } from "@/lib/guide/contract";
import { analyzeIntent, instructionRisk, privacyRisk } from "@/lib/guide/rules";
import { createDemand } from "@/server/demands/write";
import { HttpError } from "@/lib/http";

export async function submitPersonalDemand(buyerId: string, input: z.infer<typeof personalDemandInput>) {
  if (privacyRisk(input.intent) || instructionRisk(input.intent)) throw new HttpError(400, "请移除联系方式、凭证或其他敏感信息后再提交。");
  const analysis = analyzeIntent(input);
  return createDemand(buyerId, {
    source: input.fromGuide ? "GUIDE" : "PERSONAL", confirmed: true, requestId: input.requestId,
    description: input.intent, budgetCents: analysis.budgetCents ?? undefined,
    scenario: analysis.scenarios[0], deliveryKind: analysis.deliveryKind ?? undefined, restrictions: analysis.restrictions,
  });
}
