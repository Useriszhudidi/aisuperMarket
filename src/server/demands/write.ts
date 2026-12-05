import type { Prisma } from "@prisma/client";
import type { z } from "zod";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { canManageCatalog } from "@/lib/auth/permissions";
import { privacyRisk } from "@/lib/guide/rules";
import type { customerDemandInput, demandsAction, manualDemandInput } from "@/lib/demands/contract";
import { eligibleOffer, offerEligibilitySelect, skuEligibilitySelect } from "@/server/catalog/eligibility";
import { publicCategoryIds } from "@/server/catalog/categories";
import { assertActiveBuyer } from "@/server/orders/checkout";

export type Tx = Prisma.TransactionClient;
export const canOperateDemand = canManageCatalog;

export async function lockDemand(tx: Tx, id: string, owner?: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "GuideDemand" WHERE id = ${id} AND (${owner ?? null}::text IS NULL OR "buyerId" = ${owner ?? null}) FOR UPDATE
  `;
  if (!rows.length) throw new HttpError(404, "需求不存在。");
  return tx.guideDemand.findUniqueOrThrow({ where: { id } });
}

export async function operator(tx: Tx, id: string) {
  const actor = await tx.user.findUnique({ where: { id, status: "ACTIVE" }, select: { role: true } });
  if (!actor || !canOperateDemand(actor.role)) throw new HttpError(403, "无权处理需求与报价。");
  return actor;
}

export async function ownedByOperator(tx: Tx, actorId: string, demandId: string) {
  const actor = await operator(tx, actorId);
  const demand = await lockDemand(tx, demandId);
  if (demand.assigneeId !== actorId && !(actor.role === "ADMIN" && demand.assigneeId)) throw new HttpError(403, "请由已领取的运营人员处理。");
  return demand;
}

export async function demandEvent(tx: Tx, demandId: string, actorId: string, action: string, note?: string, internal = false) {
  await tx.demandEvent.create({ data: { demandId, actorId, action, note, internal } });
  await tx.auditLog.create({ data: { actorId, entity: "demands", entityId: demandId, action, change: {} } });
}

type CustomerInput = z.infer<typeof customerDemandInput>;
type ManualInput = z.infer<typeof manualDemandInput>;

function details(input: CustomerInput | ManualInput) {
  if (privacyRisk(input.description) || (input.deliveryRequirements && privacyRisk(input.deliveryRequirements))) {
    throw new HttpError(400, "请移除联系方式、凭证及其他敏感信息。");
  }
  return {
    description: input.description, budgetMinCents: input.budgetMinCents ?? null,
    budgetCents: input.budgetCents ?? null, scenario: input.scenario ?? null,
    deliveryKind: input.deliveryKind ?? null, deliveryRequirements: input.deliveryRequirements ?? null,
    restrictions: [...new Set(input.restrictions ?? [])].sort(),
  };
}

export async function validateInquiry(tx: Tx, id: string) {
  const includeDemo = process.env.NODE_ENV !== "production";
  const sku = await tx.sku.findFirst({ where: {
    id, status: "ACTIVE", product: { isPrivate: false, status: "ACTIVE", ...(includeDemo ? {} : { isDemo: false }) },
  }, select: {
    ...skuEligibilitySelect, id: true, name: true, deliveryKind: true,
    product: { select: { name: true, categoryId: true, isDemo: true } },
    offers: { where: { status: "CONFIRMED" }, select: offerEligibilitySelect },
  } });
  if (!sku) throw new HttpError(404, "询价规格不存在。");
  const categories = await tx.category.findMany({ select: { id: true, parentId: true, status: true, isDemo: true } });
  if (!publicCategoryIds(categories, includeDemo).has(sku.product.categoryId) ||
      eligibleOffer(sku, sku.offers, new Date(), includeDemo && sku.product.isDemo)) throw new HttpError(404, "询价规格不存在。");
  return { id: sku.id, label: `${sku.product.name} · ${sku.name}`, deliveryKind: sku.deliveryKind };
}

function matchesTerms(existing: Awaited<ReturnType<typeof lockDemand>>, terms: ReturnType<typeof details>) {
  return existing.description === terms.description && existing.budgetMinCents === terms.budgetMinCents &&
    existing.budgetCents === terms.budgetCents && existing.scenario === terms.scenario &&
    existing.deliveryKind === terms.deliveryKind && existing.deliveryRequirements === terms.deliveryRequirements &&
    existing.restrictions.join() === terms.restrictions.join();
}

export async function createDemand(buyerId: string, input: CustomerInput) {
  const terms = details(input);
  const key = { buyerId, requestId: input.requestId };
  return db.$transaction(async (tx) => {
    await assertActiveBuyer(tx, buyerId);
    const inquirySkuId = input.inquirySkuId ?? null;
    const prior = await tx.guideDemand.findUnique({ where: { buyerId_requestId: key } });
    if (prior) {
      if (!matchesTerms(prior, terms) || prior.source !== input.source || prior.inquirySkuId !== inquirySkuId) {
        throw new HttpError(409, "该提交编号已用于另一份需求。");
      }
      return { id: prior.id };
    }
    if (inquirySkuId) await validateInquiry(tx, inquirySkuId);
    const created = await tx.guideDemand.createMany({
      data: [{ ...key, ...terms, createdById: buyerId, source: input.source, inquirySkuId, confirmedAt: new Date() }], skipDuplicates: true,
    });
    const row = await tx.guideDemand.findUniqueOrThrow({ where: { buyerId_requestId: key } });
    if (!matchesTerms(row, terms) || row.source !== input.source || row.inquirySkuId !== inquirySkuId) throw new HttpError(409, "该提交编号已用于另一份需求。");
    if (created.count) await demandEvent(tx, row.id, buyerId, "CREATED");
    return { id: row.id };
  });
}

export async function createManualDemand(actorId: string, input: ManualInput) {
  const terms = details(input);
  return db.$transaction(async (tx) => {
    await operator(tx, actorId);
    if (input.buyerId) await assertActiveBuyer(tx, input.buyerId);
    const key = { createdById: actorId, requestId: input.requestId };
    const created = await tx.guideDemand.createMany({ data: [{
      ...key, ...terms, buyerId: input.buyerId, source: "MANUAL", legalRef: input.legalRef,
    }], skipDuplicates: true });
    const row = await tx.guideDemand.findUnique({ where: { createdById_requestId: key } });
    if (!row || row.source !== "MANUAL" || !matchesTerms(row, terms) || row.legalRef !== input.legalRef ||
      (input.buyerId && row.buyerId !== input.buyerId)) throw new HttpError(409, "该提交编号已用于另一份需求。");
    if (created.count) await demandEvent(tx, row.id, actorId, "CREATED");
    return { id: row.id };
  });
}

export async function changeDemand(actorId: string, demandId: string, input: z.infer<typeof demandsAction>, staff: boolean) {
  return db.$transaction(async (tx) => {
    const actor = staff ? await operator(tx, actorId) : (await assertActiveBuyer(tx, actorId), null);
    const demand = await lockDemand(tx, demandId, staff ? undefined : actorId);
    if (["CONVERTED", "CLOSED"].includes(demand.status) && input.action !== "supplement") throw new HttpError(409, "需求已结束。");
    if (input.action === "supplement" || input.action === "confirm") {
      if (staff) throw new HttpError(403, "仅关联客户可执行此操作。");
      if (input.action === "confirm") {
        if (demand.source !== "MANUAL") throw new HttpError(409, "当前需求无需确认线索。");
        if (demand.confirmedAt) return { id: demand.id };
        await tx.guideDemand.update({ where: { id: demandId }, data: { confirmedAt: new Date() } });
        await demandEvent(tx, demandId, actorId, "CONFIRMED");
      } else {
        if (!demand.confirmedAt || demand.status === "CLOSED") throw new HttpError(409, "需求当前不可补充。");
        if (privacyRisk(input.note)) throw new HttpError(400, "请移除联系方式或凭证。");
        await tx.guideDemand.update({ where: { id: demandId }, data: { updatedAt: new Date() } });
        await demandEvent(tx, demandId, actorId, "SUPPLEMENTED", input.note);
      }
      return { id: demand.id };
    }
    if (!actor) throw new HttpError(403, "无权代替运营处理需求。");
    if (input.action === "claim") {
      if (demand.assigneeId === actorId) return { id: demand.id };
      if (demand.assigneeId || demand.status !== "NEW") throw new HttpError(409, "需求已由其他运营领取。");
      await tx.guideDemand.update({ where: { id: demandId }, data: { assigneeId: actorId, status: "IN_PROGRESS" } });
      await demandEvent(tx, demandId, actorId, "CLAIMED");
      return { id: demand.id };
    }
    if (demand.assigneeId !== actorId && !(actor.role === "ADMIN" && demand.assigneeId)) throw new HttpError(403, "请先领取需求。");
    switch (input.action) {
      case "followup":
        await tx.guideDemand.update({ where: { id: demandId }, data: { updatedAt: new Date() } });
        await demandEvent(tx, demandId, actorId, "FOLLOWUP", input.note, true);
        break;
      case "bind":
        if (demand.source !== "MANUAL" || demand.buyerId || demand.confirmedAt) throw new HttpError(409, "该线索已有客户归属。");
        await assertActiveBuyer(tx, input.buyerId);
        await tx.guideDemand.update({ where: { id: demandId }, data: { buyerId: input.buyerId } });
        await demandEvent(tx, demandId, actorId, "LINKED");
        break;
      case "match": {
        const offer = await tx.supplierOffer.findFirst({ where: {
          id: input.offerId, status: "CONFIRMED", supplier: { status: "ACTIVE" }, sku: { status: "ACTIVE", product: { isPrivate: false, status: "ACTIVE" } },
        }, select: { id: true } });
        if (!offer) throw new HttpError(409, "该供货方案暂不可匹配。");
        if (demand.matchedOfferId === offer.id) return { id: demand.id };
        await withdrawOpenQuotes(tx, demandId);
        await tx.guideDemand.update({ where: { id: demandId }, data: { matchedOfferId: offer.id, status: "MATCHED" } });
        await demandEvent(tx, demandId, actorId, "MATCHED");
        break;
      }
      case "close":
        await withdrawOpenQuotes(tx, demandId);
        await tx.guideDemand.update({ where: { id: demandId }, data: { status: "CLOSED" } });
        await demandEvent(tx, demandId, actorId, "CLOSED");
        break;
    }
    return { id: demand.id };
  });
}

export async function withdrawOpenQuotes(tx: Tx, demandId: string) {
  await tx.quoteVersion.updateMany({ where: { quote: { demandId }, status: { in: ["DRAFT", "SENT"] } }, data: { status: "WITHDRAWN" } });
}
