import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { db } from "@/lib/db";
import { readPublicCatalog } from "@/server/catalog/public";
import { submitPersonalDemand } from "@/server/guide/demand";
import { FakeProvider } from "@/server/guide/model";
import { limitGuide, reserveModel } from "@/server/guide/quota";
import { recommend } from "@/server/guide/recommend";

afterAll(async () => { await db.$disconnect(); });

async function guideProduct() {
  const slug = `guide-${randomUUID()}`;
  const category = await db.category.create({ data: { slug, name: "流程验证", status: "ACTIVE" } });
  const product = await db.product.create({ data: {
    slug, name: "蟠桃客服工单助手", categoryId: category.id, summary: "客服工单分流", description: "团队客服工单和工作流自动化",
    audience: "企业团队", scenes: ["automation"], status: "ACTIVE",
  } });
  const supplier = await db.supplier.create({ data: { name: "内部采购方", code: slug, status: "ACTIVE", contactRef: "INTERNAL-BANK-ACCOUNT" } });
  const sku = await db.sku.create({ data: {
    productId: product.id, name: "标准模板包", description: "客服工单模板", audience: "团队", scenes: ["automation"],
    code: "base", status: "ACTIVE", priceMode: "FIXED", priceCents: 12900, billingKind: "ONE_TIME", billingLabel: "套",
    deliveryKind: "DIGITAL", delivery: "流程资料", timing: "一个工作日", limits: "支持团队使用", support: "按条款",
    authorization: "VERIFIED", authorizationRef: "INTERNAL-SKU-AUTH", saleEnabled: true, minMarginBps: 1000, refundPolicyVersion: "1",
  } });
  const offer = await db.supplierOffer.create({ data: {
    skuId: sku.id, supplierId: supplier.id, label: "内部供货", costCents: 6521, status: "CONFIRMED", authorization: "VERIFIED", authorizationRef: "INTERNAL-OFFER-AUTH",
    validFrom: new Date(Date.now() - 60_000), validUntil: new Date(Date.now() + 120_000), leadTime: "当日",
  } });
  return { product, sku, offer };
}

it("rechecks live database offers, suppresses unauthorised or expired fixed SKUs and accepts native manual quotes", async () => {
  const { product, sku, offer } = await guideProduct();
  const load = () => readPublicCatalog(db, false, { slug: product.slug });
  const input = { intent: "企业团队需要蟠桃客服工单助手", budgetCents: 15000 };
  const first = await recommend(input, load);
  expect(first.picks.map((item) => item.sku.id)).toEqual([sku.id]);
  expect(JSON.stringify(first)).not.toMatch(/INTERNAL-|6521|costCents|authorizationRef|supplierId/);
  await db.sku.update({ where: { id: sku.id }, data: { authorization: "REJECTED", saleEnabled: false } });
  expect(await recommend(input, load)).toMatchObject({ picks: [], unmet: ["qualification"] });
  await db.sku.update({ where: { id: sku.id }, data: { authorization: "VERIFIED", saleEnabled: true } });
  await db.supplierOffer.update({ where: { id: offer.id }, data: { costCents: 12000 } });
  expect(await recommend(input, load)).toMatchObject({ picks: [], unmet: ["qualification"] });
  await db.supplierOffer.update({ where: { id: offer.id }, data: { costCents: 6521, validUntil: new Date(Date.now() - 1000) } });
  expect(await recommend(input, load)).toMatchObject({ picks: [], unmet: ["qualification"] });
  await db.sku.update({ where: { id: sku.id }, data: { priceMode: "QUOTE", priceCents: null, saleEnabled: false } });
  expect(await recommend(input, load)).toMatchObject({ picks: [], unmet: ["quoteBudget"] });
  expect((await recommend({ intent: input.intent }, load)).picks[0].sku.price).toMatchObject({ mode: "quote" });
});

it("validates the model's candidate set again when an offer changes during analysis", async () => {
  const { product, offer } = await guideProduct();
  const load = () => readPublicCatalog(db, false, { slug: product.slug });
  const fake = new FakeProvider();
  const result = await recommend({ intent: "蟠桃客服工单助手，预算 200 元" }, load, {
    provider: { analyze: async (projection, signal) => {
      expect(JSON.stringify(projection)).not.toMatch(/INTERNAL|6521|授权凭证/);
      await db.supplierOffer.update({ where: { id: offer.id }, data: { status: "PAUSED" } });
      return fake.analyze(projection, signal);
    } },
    reserve: async () => async () => {},
  });
  expect(result).toMatchObject({ picks: [], mode: "rules", unmet: ["qualification"] });
});

it("atomically limits anonymous requests, reserves a global model concurrency and observes daily caps", async () => {
  await db.rateLimit.deleteMany({ where: { key: { startsWith: "guide:" } } });
  const now = Date.UTC(2030, 1, 2, 12);
  const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => limitGuide(new Headers({
    "x-forwarded-for": `198.51.100.${i}`, "x-market-client-ip": `198.51.100.${i}`,
  }), undefined, "recommend", now)));
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(8);
  for (const rejected of results) if (rejected.status === "rejected") expect(rejected.reason).toMatchObject({ status: 429 });
  await expect(limitGuide(new Headers(), "signed-guide-buyer", "recommend", now)).resolves.toBeUndefined();

  const leases = await Promise.all(Array.from({ length: 5 }, () => reserveModel(randomUUID(), now)));
  expect(leases.filter(Boolean)).toHaveLength(2);
  await Promise.all(leases.map((release) => release?.()));
  const buyer = randomUUID();
  for (let count = 0; count < 6; count++) {
    const release = await reserveModel(buyer, now);
    expect(release).toBeTypeOf("function");
    await release!();
  }
  expect(await reserveModel(buyer, now)).toBeUndefined();
  await db.rateLimit.update({ where: { key: "guide:model:daily:global" }, data: { count: 60 } });
  expect(await reserveModel(randomUUID(), now)).toBeUndefined();
  const next = await reserveModel(buyer, now + 86_400_000);
  expect(next).toBeTypeOf("function");
  await next!();
});

it("persists only an explicitly selected personal demand and deduplicates its request key", async () => {
  const owner = await db.user.create({ data: { name: "个人需求验收", email: `${randomUUID()}@example.test` } });
  const input = { intent: "个人使用的离线文档归档工具，预算 200 元", audience: "personal", requestId: randomUUID(),
    confirmed: true, restrictions: ["offline"] } as const;
  const valid = { ...input, restrictions: [...input.restrictions] };
  const result = await submitPersonalDemand(owner.id, valid);
  await expect(submitPersonalDemand(owner.id, valid)).resolves.toEqual(result);
  await expect(submitPersonalDemand(owner.id, { ...valid, budgetCents: 500 })).rejects.toMatchObject({ status: 409 });
  await expect(submitPersonalDemand(owner.id, { ...valid, requestId: randomUUID(), intent: "联系 person@example.test 提交" }))
    .rejects.toMatchObject({ status: 400 });
  expect(await db.guideDemand.findMany({ where: { buyerId: owner.id } })).toMatchObject([
    { id: result.id, description: input.intent, budgetCents: 20_000, restrictions: ["offline"] },
  ]);
});
