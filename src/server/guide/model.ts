import { z } from "zod";
import { env } from "@/lib/env";
import { evidenceIds, maxBudgetCents, restrictionIds, scenarioIds } from "@/lib/guide/contract";
import type { RuleResult } from "@/lib/guide/rules";

const maxOutput = 2800;
export const modelTimeoutMs = 1100;

export function modelProjection(result: RuleResult) {
  const { analysis, picks } = result;
  return {
    keywords: analysis.keywords,
    scenes: analysis.scenarios,
    audience: analysis.audience,
    budgetCents: analysis.budgetCents,
    deliveryKind: analysis.deliveryKind,
    restrictions: analysis.restrictions,
    candidates: picks.map(({ sku, evidence }) => ({ skuId: sku.id, evidence })),
  };
}

export type ModelProjection = ReturnType<typeof modelProjection>;
export interface AIProvider {
  analyze(input: ModelProjection, signal: AbortSignal): Promise<string>;
}

const outputSchema = z.strictObject({
  scenes: z.array(z.enum(scenarioIds)).max(3),
  budgetCents: z.number().int().min(0).max(maxBudgetCents).nullable(),
  restrictions: z.array(z.enum(restrictionIds)).max(3),
  explanations: z.array(z.strictObject({
    skuId: z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/),
    evidence: z.array(z.enum(evidenceIds)).min(1).max(8),
  })).min(1).max(4),
});
const sameSet = <T>(a: T[], b: readonly T[]) => new Set(a).size === a.length && a.length === b.length && a.every((item) => b.includes(item));

export function readModelOutput(value: string, projection: ModelProjection) {
  if (typeof value !== "string" || value.length > maxOutput) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { return null; }
  const result = outputSchema.safeParse(parsed);
  if (!result.success) return null;
  const data = result.data;
  if (!sameSet(data.scenes, projection.scenes) || data.budgetCents !== projection.budgetCents ||
      !sameSet(data.restrictions, projection.restrictions) ||
      !sameSet(data.explanations.map(({ skuId }) => skuId), projection.candidates.map(({ skuId }) => skuId))) return null;
  if (data.explanations.some(({ skuId, evidence }) => {
    const allowed = projection.candidates.find((candidate) => candidate.skuId === skuId)?.evidence ?? [];
    return new Set(evidence).size !== evidence.length || evidence.some((item) => !allowed.includes(item));
  })) return null;
  return data;
}

export class FakeProvider implements AIProvider {
  async analyze(projection: ModelProjection, signal: AbortSignal) {
    signal.throwIfAborted();
    return JSON.stringify({
      scenes: projection.scenes, budgetCents: projection.budgetCents, restrictions: projection.restrictions,
      explanations: projection.candidates.map(({ skuId, evidence }) => ({ skuId, evidence: evidence.slice(0, 3) })),
    });
  }
}

export function configuredProvider(
  config: { NODE_ENV: typeof env.NODE_ENV; AI_ENABLED: typeof env.AI_ENABLED; AI_PROVIDER?: string } = env,
) {
  return config.NODE_ENV !== "production" && config.AI_ENABLED === "true" && config.AI_PROVIDER === "fake"
    ? new FakeProvider() : undefined;
}

export async function modelResult(provider: AIProvider, projection: ModelProjection, timeout = modelTimeoutMs,
  release: () => Promise<void> = async () => {},
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const task = Promise.resolve().then(() => provider.analyze(projection, controller.signal));
  // Keep the slot while the provider is still running, even when the response times out.
  void task.then(release, release).catch(() => {});
  try {
    const value = await Promise.race([
      task,
      new Promise<null>((resolve) => { timer = setTimeout(() => { controller.abort(); resolve(null); }, timeout); }),
    ]);
    return value === null ? null : readModelOutput(value, projection);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
