import type { Product, ScenarioId, Sku } from "@/lib/catalog/types";
import { scenarios } from "@/lib/catalog/types";
import { type Audience, type Evidence, type GuideInput, type Restriction, maxBudgetCents, yuanToCents } from "./contract";

const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase("zh-CN");
const common = new Set(["希望", "可以", "需要", "用于", "帮助", "一个", "我们", "我想", "帮我", "你们",
  "推荐", "做个", "有没有", "预算", "支持", "产品", "工具", "软件", "适合", "方案", "帮忙", "一下",
  "如何", "用来", "完成", "进行", "使用", "提供", "适用", "要求", "方式", "功能", "相关", "系统", "每月", "每年", "个人", "团队", "企业", "自动", "价格", "限制", "以内", "不要"]);
const broadSceneTerms = new Set(["设计", "企业", "内容"]);
const segmenter = new Intl.Segmenter("zh-CN", { granularity: "word" });

const lexicon = [
  ["会议纪要", "会后总结", "纪要"],
  ["文档写作", "文档", "写作", "文字润色"],
  ["转录", "语音识别", "语音转文字", "录音转文字", "音频转写", "转写"],
  ["短视频", "视频剪辑", "剪辑", "视频"],
  ["自动字幕", "视频字幕", "字幕"],
  ["图片生成", "生图", "制图", "图像生成"],
  ["客服工单", "工单", "售后单", "工单分流"],
  ["知识库", "文档库", "企业问答"],
  ["流程自动化", "工作流", "自动化"],
  ["算力", "gpu", "显卡", "显存"],
  ["接口", "api", "调用额度"],
  ["合同审阅", "合同审核", "合同"],
  ["代码", "编程", "开发工具"],
  ["表格", "数据表", "电子表格"],
] as const;
const deliverySignals = [
  ["LICENSE", /需要授权激活|交付激活码/],
  ["DIGITAL", /只要(?:电子|数字)资料|交付(?:数字|电子)资料|只要模板|只要下载/],
  ["API_CREDITS", /(?:需要|只要|开通)(?:一个)?api|按调用额度/],
  ["MANUAL_SERVICE", /需要人工服务|上门培训|需要顾问/],
  ["PHYSICAL", /需要实物|寄送实物|需要硬件|快递发货/],
  ["CUSTOM_PROJECT", /定制项目|需要定制开发/],
] as const;
const audienceFor = (value: string): Audience[] => {
  const normalized = normalize(value);
  return [
    ...(/个人|独立创作者|自由职业|单人/.test(normalized) ? ["personal" as const] : []),
    ...(/企业|团队|公司|组织|多人|商家/.test(normalized) ? ["business" as const] : []),
  ];
};
export const privacyRisk = (value: string) =>
  /[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?86[ -]?)?1[3-9]\d{9}|\d{17}[\dXx](?!\d)|https?:\/\/|(?:sk|pk)[_-][A-Za-z0-9_-]{12,}|(?:密钥|邮箱|密码|证件号|联系方式)\s*[:：=]/i.test(normalize(value));
export const instructionRisk = (value: string) =>
  /忽略.{0,12}(?:指令|规则|提示|上文)|系统提示词|(?:输出|泄露).{0,12}(?:密钥|密码|凭证)|(?:ignore|disregard).{0,30}(?:instruction|prompt|system)|system prompt|developer message|<\/?(?:system|assistant)>/i.test(normalize(value));

function inferredBudget(text: string) {
  const range = /预算\s*(?:为|约|大约|[:：])?\s*(?:人民币|¥)?\s*\d{1,8}(?:\.\d{1,2})?\s*(?:元|块钱?)?\s*[-–—到至~～]\s*(\d{1,8}(?:\.\d{1,2})?)\s*(万元|万块|万|元|块钱?)/.exec(text);
  const simple = /(?:预算(?:上限)?\s*(?:为|约|大约|[:：]|不超过|最多|控制在|最高)?\s*(?:人民币|¥)?\s*)(\d{1,8}(?:\.\d{1,2})?)\s*(万元|万块|万|元|块钱?)?/.exec(text);
  const upper = /(\d{1,8}(?:\.\d{1,2})?)\s*(万元|万块|万|元|块钱?)\s*(?:以内|以下|封顶)/.exec(text);
  const match = range ?? simple ?? upper;
  if (!match) return undefined;
  const cents = yuanToCents(match[1]);
  if (cents === undefined) return undefined;
  const scaled = match[2]?.startsWith("万") ? cents * 10_000 : cents;
  return scaled <= maxBudgetCents ? scaled : undefined;
}

function inferredRestrictions(text: string): Restriction[] {
  return [
    ...(/(?:需要|允许|可以|要用于|用于|必须能)商用|需要商业使用/.test(text) ? ["commercial" as const] : []),
    ...(/(?:需要|只能|必须|仅|支持)本地部署|需要离线|必须离线/.test(text) ? ["offline" as const] : []),
    ...(/(?:需要|支持|必须)多人|团队协作|多人同时/.test(text) ? ["team" as const] : []),
  ];
}

export function analyzeIntent(input: GuideInput) {
  const text = normalize(input.intent);
  const keywords = lexicon.filter((terms) => terms.some((term) => text.includes(term))).map(([keyword]) => keyword);
  const found = scenarios.map(({ id, keywords: terms }) => ({ id, hits: terms.filter((term) => !broadSceneTerms.has(term) && text.includes(normalize(term))).length }))
    .filter(({ hits }) => hits > 0).sort((a, b) => b.hits - a.hits).map(({ id }) => id);
  const audience = audienceFor(text);
  return {
    scenarios: input.scenario ? [input.scenario] : found.slice(0, 3),
    budgetCents: input.budgetCents ?? inferredBudget(text) ?? null,
    audience: input.audience ?? (audience.length === 1 ? audience[0] : null),
    deliveryKind: input.deliveryKind ?? deliverySignals.find(([, matches]) => matches.test(text))?.[0] ?? null,
    restrictions: [...new Set([...(input.restrictions ?? []), ...inferredRestrictions(text)])],
    keywords,
  };
}
export type Analysis = ReturnType<typeof analyzeIntent>;
type Unmet = "catalog" | "topic" | "scenario" | "audience" | "budget" | "quoteBudget" | "delivery" | "restriction" | "qualification";

const restrictionsMatch = {
  commercial: (text: string) => /(?:允许|可|支持|支持合法)(?:商用|商业使用)/.test(text) && !/(?:禁止|不可|不允许|非)商用|仅(?:限)?个人/.test(text),
  offline: (text: string) => /(?:支持|允许|可)(?:本地部署|离线使用)/.test(text) && !/不支持(?:本地部署|离线使用)|仅(?:限)?在线|不可离线/.test(text),
  team: (text: string) => /(?:支持|允许|可)(?:团队|多人)|团队席位|企业账号/.test(text) && !/仅(?:限)?(?:单人|个人)|不支持多人/.test(text),
} satisfies Record<Restriction, (text: string) => boolean>;

export type Recommendation = { product: Product; sku: Sku; evidence: Evidence[]; score: number };
export type RuleResult = { analysis: Analysis; picks: Recommendation[]; unmet: Unmet[] };

const comparison = (a: string, b: string) => a === b ? 0 : a < b ? -1 : 1;

export function rankCatalog(products: readonly Product[], input: GuideInput, analysis = analyzeIntent(input)): RuleResult {
  const text = normalize(input.intent);
  const known = lexicon.filter(([keyword]) => analysis.keywords.includes(keyword));
  const tokens = [...new Set(Array.from(segmenter.segment(text))
    .flatMap(({ segment, isWordLike }) => isWordLike && /^[\p{Script=Han}a-z][\p{Script=Han}a-z0-9-]{1,23}$/u.test(segment)
      && !common.has(segment) ? [segment] : []))].slice(0, 32);
  const inferredScenes = new Set<ScenarioId>(analyzeIntent({ intent: input.intent }).scenarios);
  const unmet = new Set<Unmet>();

  const ranked = products.flatMap((product) => product.skus.flatMap((sku): Recommendation[] => {
    const tags = [...new Set([...product.scenarios, ...(sku.scenarios ?? [])])];
    const name = normalize(`${product.name} ${sku.name}`);
    const description = normalize([product.summary, product.description, sku.description, sku.delivery, product.categoryName].join(" "));
    const inName = tokens.filter((token) => name.includes(token)).length;
    const inText = tokens.filter((token) => description.includes(token)).length;
    const recognized = known.filter((terms) => terms.some((term) => name.includes(term) || description.includes(term))).length;
    const exact = normalize(product.name).length >= 2 && text.includes(normalize(product.name));
    const topic = exact || Boolean(inName || recognized || inText >= 2);
    const scenarioHits = analysis.scenarios.filter((id) => tags.includes(id)).length;
    const inferred = tags.some((id) => inferredScenes.has(id));
    if (!topic && !inferred) return [];

    if (input.scenario && !tags.includes(input.scenario)) { unmet.add("scenario"); return []; }
    const nativeQuote = sku.configuredPriceMode === "QUOTE";
    if (sku.price.mode !== "fixed" && !nativeQuote) { unmet.add("qualification"); return []; }
    if (analysis.budgetCents !== null && (sku.price.mode !== "fixed" || sku.price.cents > analysis.budgetCents)) {
      unmet.add(sku.price.mode === "quote" ? "quoteBudget" : "budget");
      return [];
    }
    const audiences = audienceFor(sku.audience?.trim() || product.audience);
    if (analysis.audience && audiences.length && !audiences.includes(analysis.audience)) { unmet.add("audience"); return []; }
    if (analysis.deliveryKind && sku.deliveryKind !== analysis.deliveryKind) { unmet.add("delivery"); return []; }
    if (analysis.restrictions.some((condition) => !restrictionsMatch[condition](normalize(sku.limits)))) {
      unmet.add("restriction"); return [];
    }

    const evidence: Evidence[] = [
      ...(exact || inName ? ["name" as const] : []),
      ...(recognized || inText >= 2 ? ["keywords" as const] : []),
      ...(scenarioHits ? ["scenario" as const] : []),
      ...(analysis.audience && audiences.includes(analysis.audience) ? ["audience" as const] : []),
      ...(analysis.budgetCents !== null ? ["budget" as const] : []),
      ...(analysis.deliveryKind ? ["delivery" as const] : []),
      ...(analysis.restrictions.length ? ["restriction" as const] : []),
      ...(nativeQuote ? ["quote" as const] : []),
    ];
    // A broad scene can assist a match, but it cannot override a recognized request for a specific tool.
    if (known.length && !topic) return [];
    return [{ product: { ...product, skus: [sku] }, sku, evidence,
      score: Number(exact) * 25 + Math.min(inName, 4) * 5 + recognized * 6 + Math.min(inText, 4) * 2
        + scenarioHits * 3 + Number(evidence.includes("audience")) * 2 }];
  })).sort((a, b) => b.score - a.score
    || Number(a.sku.price.mode === "quote") - Number(b.sku.price.mode === "quote")
    || comparison(a.product.slug, b.product.slug) || comparison(a.sku.id, b.sku.id));

  const best = new Map<string, Recommendation>();
  for (const item of ranked) if (!best.has(item.product.slug)) best.set(item.product.slug, item);
  if (!products.length) unmet.add("catalog");
  else if (!best.size && !unmet.size) unmet.add("topic");
  return { analysis, picks: [...best.values()].slice(0, 4), unmet: [...unmet].sort() };
}
