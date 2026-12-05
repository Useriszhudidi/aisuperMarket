import { createHmac, randomUUID } from "node:crypto";
import type { QuoteStatus, QuoteVersion } from "@prisma/client";
import type { z } from "zod";
import { authConfig } from "@/lib/auth/config";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { HttpError } from "@/lib/http";
import { privacyRisk } from "@/lib/guide/rules";
import type { acceptQuoteInput, quoteDraftInput } from "@/lib/demands/contract";
import { assertActiveBuyer, assertCheckoutOpen, confirmationMatches, orderLifetime } from "@/server/orders/checkout";
import { createOrderFromSnapshot } from "@/server/orders/write";
import { checkProcurementOffer } from "@/server/payments/fulfillment";
import { demandEvent, lockDemand, ownedByOperator, withdrawOpenQuotes, type Tx } from "./write";

type Draft = z.infer<typeof quoteDraftInput>;

export function quoteState(status: QuoteStatus, expiresAt: Date, now = new Date()): QuoteStatus {
  return status === "SENT" && expiresAt <= now ? "EXPIRED" : status;
}

const offerSelect = { id: true, skuId: true, label: true, costCents: true, supplier: { select: { name: true } },
  sku: { select: { deliveryKind: true } } } as const;
const versions = { orderBy: { number: "desc" as const }, take: 1 };

export const quoteTermsSelect = {
  id: true, number: true, status: true, title: true, scope: true, amountCents: true, currency: true,
  deliveryKind: true, timing: true, acceptanceCriteria: true, limits: true, refundTerms: true, refundPolicyVersion: true,
  expiresAt: true, sentAt: true, acceptedAt: true,
} as const;

export function quoteConfirmation(buyerId: string, quote: Pick<QuoteVersion, keyof typeof quoteTermsSelect>) {
  return createHmac("sha256", authConfig.secret).update("ai-market.quote.v1\0").update(JSON.stringify([
    buyerId, quote.id, quote.number, quote.title, quote.scope, quote.amountCents, quote.currency,
    quote.deliveryKind, quote.timing, quote.acceptanceCriteria, quote.limits, quote.refundTerms, quote.refundPolicyVersion, quote.expiresAt,
  ])).digest("hex");
}

export async function createQuoteDraft(actorId: string, demandId: string, input: Draft) {
  if ([input.title, input.scope, input.timing, input.acceptanceCriteria, input.limits, input.refundTerms].some(privacyRisk)) {
    throw new HttpError(400, "客户可见条款不得包含联系方式或凭证。");
  }
  return db.$transaction(async (tx) => {
    const demand = await ownedByOperator(tx, actorId, demandId);
    const existing = await tx.quoteVersion.findUnique({ where: { requestId: input.requestId }, include: { quote: true } });
    if (existing) {
      if (existing.quote.demandId !== demandId || existing.actorId !== actorId || !draftMatches(existing, input)) {
        throw new HttpError(409, "该提交编号已用于另一份报价。");
      }
      return { id: existing.id };
    }
    if (!demand.buyerId || !demand.confirmedAt || !demand.matchedOfferId ||
        !["MATCHED", "QUOTED"].includes(demand.status)) throw new HttpError(409, "请先确认客户并匹配供货方案。");
    const expiresAt = new Date(input.expiresAt);
    if (expiresAt <= new Date()) throw new HttpError(400, "请填写未来的报价截止时间。");
    const offer = await tx.supplierOffer.findUniqueOrThrow({ where: { id: demand.matchedOfferId }, select: offerSelect });
    if (offer.costCents === null) throw new HttpError(409, "供货方案尚未确认成本。");

    const quote = await tx.quote.upsert({ where: { demandId }, create: { demandId }, update: {},
      select: { id: true, versions: { ...versions, select: { number: true } } } });
    await withdrawOpenQuotes(tx, demandId);

    const row = await tx.quoteVersion.create({ data: {
      ...input, expiresAt, quoteId: quote.id, number: (quote.versions[0]?.number ?? 0) + 1, actorId,
      estimatedCostCents: offer.costCents, supplierOfferId: offer.id, supplierName: offer.supplier.name,
      offerLabel: offer.label, deliveryKind: offer.sku.deliveryKind,
    }, select: { id: true } });
    await tx.guideDemand.update({ where: { id: demandId }, data: { status: "MATCHED" } });
    await demandEvent(tx, demandId, actorId, "DRAFT", undefined, true);
    return row;
  });
}

function draftMatches(row: QuoteVersion, input: Draft) {
  return row.title === input.title && row.scope === input.scope && row.amountCents === input.amountCents &&
    row.timing === input.timing && row.acceptanceCriteria === input.acceptanceCriteria && row.limits === input.limits &&
    row.refundTerms === input.refundTerms && row.refundPolicyVersion === input.refundPolicyVersion &&
    row.expiresAt.getTime() === new Date(input.expiresAt).getTime();
}

async function validateSupply(tx: Tx, quote: QuoteVersion, skuId: string) {
  const checked = await checkProcurementOffer(tx, {
    skuId, supplierOfferId: quote.supplierOfferId, unitPriceCents: quote.amountCents, estimatedCostCents: quote.estimatedCostCents,
  }, new Date(), env.NODE_ENV !== "production", undefined, true);
  if ("reason" in checked || checked.offer.source.deliveryKind !== quote.deliveryKind ||
      quote.expiresAt > checked.offer.validUntil || quote.expiresAt <= new Date()) {
    throw new HttpError(409, "供货期限、授权、成本或毛利已变化，请核查并重新出具报价。");
  }
  return checked.offer;
}

async function reference(id: string, buyerId?: string) {
  const version = await db.quoteVersion.findFirst({ where: { id, ...(buyerId ? { sentAt: { not: null }, quote: { demand: { buyerId } } } : {}) },
    select: { quote: { select: { demandId: true } } } });
  if (!version) throw new HttpError(404, "报价不存在。");
  return version.quote.demandId;
}

async function activeVersion(tx: Tx, id: string) {
  const row = await tx.quoteVersion.findUniqueOrThrow({ where: { id } });
  const current = await tx.quoteVersion.findFirst({ where: { quoteId: row.quoteId }, orderBy: { number: "desc" }, select: { id: true } });
  return { row, current: current?.id === id };
}

export async function publishQuote(actorId: string, id: string) {
  const demandId = await reference(id);
  return db.$transaction(async (tx) => {
    const demand = await ownedByOperator(tx, actorId, demandId);
    const { row, current } = await activeVersion(tx, id);
    if (current && row.status === "SENT") return { id };
    if (!current || row.status !== "DRAFT" || !demand.confirmedAt || !demand.buyerId || demand.status !== "MATCHED" ||
        demand.matchedOfferId !== row.supplierOfferId) throw new HttpError(409, "该版本当前不可发送。");
    await assertActiveBuyer(tx, demand.buyerId);
    const source = await tx.supplierOffer.findUniqueOrThrow({ where: { id: row.supplierOfferId }, select: { skuId: true } });
    const offer = await validateSupply(tx, row, source.skuId);
    const product = await tx.product.create({ data: {
      slug: `private-quote-${randomUUID()}`, name: row.title, summary: row.title, description: row.scope,
      audience: "报价客户", scenes: [], status: "ACTIVE", isPrivate: true, isDemo: offer.source.isDemo, categoryId: offer.source.categoryId,
      skus: { create: {
        sourceSkuId: source.skuId, code: "quote", name: "报价规格", description: row.scope, audience: "报价客户",
        scenes: [], status: "ACTIVE", priceMode: "FIXED", priceCents: row.amountCents, saleEnabled: false,
        billingKind: "PROJECT", billingLabel: "项目", deliveryKind: row.deliveryKind,
        delivery: row.scope, timing: row.timing, limits: row.limits, support: row.refundTerms, refundPolicyVersion: row.refundPolicyVersion,
      } },
    }, select: { skus: { select: { id: true } } } });
    await tx.quoteVersion.update({ where: { id }, data: { status: "SENT", sentAt: new Date(), privateSkuId: product.skus[0].id } });
    await tx.guideDemand.update({ where: { id: demandId }, data: { status: "QUOTED" } });
    await demandEvent(tx, demandId, actorId, "SENT", `报价第 ${row.number} 版`);
    return { id };
  });
}

export async function withdrawQuote(actorId: string, id: string) {
  const demandId = await reference(id);
  return db.$transaction(async (tx) => {
    await ownedByOperator(tx, actorId, demandId);
    const { row, current } = await activeVersion(tx, id);
    if (row.status === "WITHDRAWN") return { id };
    if (!current || !["DRAFT", "SENT"].includes(row.status)) throw new HttpError(409, "该版本不可撤回。");
    await tx.quoteVersion.update({ where: { id }, data: { status: "WITHDRAWN" } });
    await tx.guideDemand.update({ where: { id: demandId }, data: { status: "MATCHED" } });
    await demandEvent(tx, demandId, actorId, "WITHDRAWN", row.sentAt ? `报价第 ${row.number} 版` : undefined, !row.sentAt);
    return { id };
  });
}

export async function rejectQuote(buyerId: string, id: string) {
  const demandId = await reference(id, buyerId);
  return db.$transaction(async (tx) => {
    const demand = await lockDemand(tx, demandId, buyerId);
    await assertActiveBuyer(tx, buyerId);
    const { row, current } = await activeVersion(tx, id);
    if (row.status === "REJECTED") return { id };
    if (!current || demand.status !== "QUOTED" || quoteState(row.status, row.expiresAt) !== "SENT") throw new HttpError(409, "该报价已失效。");
    await tx.quoteVersion.update({ where: { id }, data: { status: "REJECTED" } });
    await tx.guideDemand.update({ where: { id: demandId }, data: { status: "MATCHED" } });
    await demandEvent(tx, demandId, buyerId, "REJECTED");
    return { id };
  });
}

export async function acceptQuote(buyerId: string, id: string, input: z.infer<typeof acceptQuoteInput>) {
  const demandId = await reference(id, buyerId);
  return db.$transaction(async (tx) => {
    const demand = await lockDemand(tx, demandId, buyerId);
    await assertActiveBuyer(tx, buyerId);
    const { row, current } = await activeVersion(tx, id);
    const digest = quoteConfirmation(buyerId, row);
    if (!confirmationMatches(input.confirmation, digest)) throw new HttpError(409, "报价条款需要重新确认。");
    if (row.status === "ACCEPTED") {
      const existing = await tx.order.findUniqueOrThrow({ where: { quoteVersionId: id }, select: { id: true } });
      return existing;
    }
    assertCheckoutOpen();
    if (!current || !demand.confirmedAt || demand.status !== "QUOTED" || quoteState(row.status, row.expiresAt) !== "SENT" ||
        !row.privateSkuId || !input.accepted) throw new HttpError(409, "报价已过期、撤回或被替换。");

    const offer = await validateSupply(tx, row, row.privateSkuId);
    const sku = await tx.sku.findUniqueOrThrow({ where: { id: row.privateSkuId }, select: {
      id: true, code: true, name: true, product: { select: { slug: true, name: true, isPrivate: true } },
    } });
    if (!sku.product.isPrivate) throw new HttpError(409, "报价规格无法核验。");
    const now = new Date();
    const expiresAt = new Date(Math.min(now.getTime() + orderLifetime, +row.expiresAt, +offer.validUntil));
    if (expiresAt <= now) throw new HttpError(409, "报价已过期。");
    const order = await createOrderFromSnapshot(tx, buyerId, row.requestId, digest, {
      now, expiresAt,
      customer: {
        skuId: sku.id, productSlug: sku.product.slug, productName: sku.product.name, skuCode: sku.code, skuName: sku.name,
        currency: row.currency, unitPriceCents: row.amountCents, quantity: 1, billingKind: "PROJECT", billingLabel: "项目",
        deliveryKind: row.deliveryKind, delivery: row.scope, timing: row.timing, limits: row.limits,
        refundTerms: row.refundTerms, refundPolicyVersion: row.refundPolicyVersion, acceptanceCriteria: row.acceptanceCriteria,
      },
      supply: { supplierOfferId: offer.id, supplierName: row.supplierName, supplierOfferLabel: row.offerLabel,
        estimatedCostCents: row.estimatedCostCents, supplyLeadTime: offer.leadTime, supplyValidUntil: offer.validUntil },
    }, id);
    await tx.quoteVersion.update({ where: { id }, data: { status: "ACCEPTED", acceptedAt: now } });
    await tx.guideDemand.update({ where: { id: demandId }, data: { status: "CONVERTED" } });
    await demandEvent(tx, demandId, buyerId, "ACCEPTED");
    return order;
  }, { isolationLevel: "ReadCommitted", maxWait: 10_000, timeout: 15_000 });
}
