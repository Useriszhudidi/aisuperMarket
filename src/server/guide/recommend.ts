import type { Catalog } from "@/lib/catalog/types";
import type { GuideInput } from "@/lib/guide/contract";
import { analyzeIntent, instructionRisk, rankCatalog, type RuleResult } from "@/lib/guide/rules";
import { modelProjection, modelResult, type AIProvider } from "./model";

type Options = {
  provider?: AIProvider;
  reserve?: () => Promise<(() => Promise<void>) | undefined>;
  timeout?: number;
};

export type GuideResult = RuleResult & { mode: "rules" | "assisted" };

export async function recommend(input: GuideInput, loadCatalog: () => Promise<Catalog>, options: Options = {}): Promise<GuideResult> {
  const analysis = analyzeIntent(input);
  const first = rankCatalog((await loadCatalog()).products, input, analysis);
  const { provider, reserve, timeout } = options;
  if (!provider || !reserve || !first.picks.length || instructionRisk(input.intent)) return { ...first, mode: "rules" };

  const release = await reserve().catch(() => undefined);
  if (!release) return { ...first, mode: "rules" };
  const output = await modelResult(provider, modelProjection(first), timeout, release);
  const fresh = rankCatalog((await loadCatalog()).products, input, analysis);
  if (!output || output.explanations.length !== fresh.picks.length) return { ...fresh, mode: "rules" };

  for (const { sku, evidence } of fresh.picks) {
    const explanation = output.explanations.find(({ skuId }) => skuId === sku.id);
    if (!explanation || explanation.evidence.some((item) => !evidence.includes(item))) return { ...fresh, mode: "rules" };
  }
  return {
    ...fresh,
    picks: fresh.picks.map((pick) => {
      const selected = output.explanations.find(({ skuId }) => skuId === pick.sku.id)!.evidence;
      return { ...pick, evidence: [...new Set([...selected, ...pick.evidence])] };
    }),
    mode: "assisted",
  };
}
