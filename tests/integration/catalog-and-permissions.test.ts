import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { db } from "@/lib/db";
import { bootstrapAdmin, createManagedUser } from "@/lib/auth/accounts";
import { readPublicCatalog } from "@/server/catalog/public";
import { writeAdmin } from "@/server/admin/write";

import { decideRefund, executeRefund, verifyManualRefund } from "@/server/aftercare/refunds";
import { requestRefundReview } from "@/server/aftercare/support";
import { confirmPurchaseFunding } from "@/server/fulfillment/funding";
import { updateProcurement } from "@/server/fulfillment/procurement";
import { verifyMerchantStatement } from "@/server/payments/settlement";
import type { ManualInput } from "@/server/payments/validation";
import { paymentFixture } from "./payment-fixture";

vi.hoisted(() => Object.assign(process.env, {
  PAYMENT_PROVIDER: "manual",
  MANUAL_PAYMENT_APPROVAL_REF: "TEST-ONLY-APPROVAL",
  MANUAL_PAYMENT_ENTITY: "隔离验收主体",
  MANUAL_PAYMENT_MERCHANT: "test-merchant",
  MANUAL_PAYMENT_CHANNEL: "CORPORATE_BANK_TRANSFER",
  MANUAL_PAYMENT_DESTINATION: "隔离验收，不使用任何真实账户",
  MANUAL_PAYMENT_ADMIN_IDS: "manual-test-authorized-admin",
  MANUAL_REFUND_APPROVAL_REF: "TEST-ONLY-REFUND-CHANNEL",
}));
const prefix = `it-${randomBytes(5).toString("hex")}`;
const password = randomBytes(18).toString("hex");
let admin: string;
let ops: string;
let finance: string;
let customer: string;
const publicCatalog = (now?: Date) => readPublicCatalog(db, false, { slug: `${prefix}-product` }, now);
const category = { slug: `${prefix}-category`, name: "集成测试分类", status: "ACTIVE", artwork: "documents", sortOrder: 1 };
const supplier = { code: `${prefix}-supplier`, name: "集成测试供应商", status: "ACTIVE", contactRef: "INTERNAL.CONTACT" };

describe("stage 03 PostgreSQL production boundaries", () => {
  beforeAll(async () => {
    admin = await bootstrapAdmin({ name: "初始管理", email: `${prefix}-admin@example.test`, password });
    const passwordHash = await hashPassword(password);
    const create = async (role: "OPS" | "FINANCE" | "CUSTOMER") => (
      await createManagedUser(db, { name: role, email: `${prefix}-${role.toLowerCase()}@example.test`, passwordHash, role, status: "ACTIVE" })
    ).id;
    [ops, finance, customer] = await Promise.all([create("OPS"), create("FINANCE"), create("CUSTOMER")]);
  });

  afterAll(async () => { await db.$disconnect(); });

  it("keeps seeded demonstrations out of the production-facing read boundary", async () => {
    expect(await db.product.count({ where: { isDemo: true } })).toBeGreaterThan(0);
    expect((await readPublicCatalog(db, true)).products.some(({ demo }) => demo)).toBe(true);
    expect((await readPublicCatalog(db, false)).products.some(({ demo }) => demo)).toBe(false);
  });

  it("initializes only one administrator and persists a real password hash", async () => {
    const account = await db.account.findFirstOrThrow({ where: { userId: admin } });
    expect(account.password).not.toEqual(password);
    expect(await verifyPassword({ hash: account.password!, password })).toBe(true);
    await expect(bootstrapAdmin({ name: "重复管理员", email: `${prefix}-again@example.test`, password })).rejects.toMatchObject({ status: 409 });
  });

  it("enforces mutation roles and rejects administrator self-modification", async () => {
    await expect(writeAdmin("no-such-user", "categories", category)).rejects.toMatchObject({ status: 403 });
    await expect(writeAdmin(customer, "categories", category)).rejects.toMatchObject({ status: 403 });
    await expect(writeAdmin(finance, "categories", category)).rejects.toMatchObject({ status: 403 });
    await expect(writeAdmin(ops, "users", {})).rejects.toMatchObject({ status: 403 });
    const user = await db.user.findUniqueOrThrow({ where: { id: admin } });
    await expect(writeAdmin(admin, "users", {
      id: admin, revision: user.updatedAt.toISOString(), name: user.name, email: user.email, role: "FINANCE", status: "ACTIVE",
    })).rejects.toMatchObject({ status: 403 });
  });

  it("persists catalog changes and degrades fixed prices when authorizations, supply or margin fail", async () => {
    const root = await writeAdmin(ops, "categories", category);
    const child = await writeAdmin(ops, "categories", { ...category, slug: `${prefix}-child`, parentId: root.id });
    const parent = await db.category.findUniqueOrThrow({ where: { id: root.id } });
    await expect(writeAdmin(ops, "categories", { ...category, id: root.id, parentId: child.id, revision: parent.updatedAt.toISOString() }))
      .rejects.toMatchObject({ status: 409 });
    const supplierRow = await writeAdmin(ops, "suppliers", supplier);
    const productData = {
      slug: `${prefix}-product`, name: "集成测试商品", summary: "独立数据库的搜索摘要", description: "公开介绍",
      status: "DRAFT", categoryId: child.id, audience: "测试用户", scenes: "office",
      coverUrl: "/market/documents.webp", detailMedia: "/market/video.webp",
    };
    const product = await writeAdmin(ops, "products", productData);
    expect((await publicCatalog()).products).toHaveLength(0);
    const skuData = {
      productId: product.id, code: "starter", name: "标准规格", description: "固定价测试", audience: "测试用户", scenes: "office",
      status: "ACTIVE", priceMode: "FIXED", priceCents: 10000, billingKind: "ONE_TIME", billingLabel: "套",
      deliveryKind: "DIGITAL", delivery: "方案文件", timing: "两天", limits: "单人使用", refundPolicyVersion: "V1",
      support: "根据书面服务条款执行", authorization: "VERIFIED", authorizationRef: "INTERNAL.SKU.EVIDENCE", minMarginBps: 1500,
    };
    const sku = await writeAdmin(ops, "skus", skuData);
    const saveSku = async (extra: Record<string, unknown>) => writeAdmin(ops, "skus", {
      ...skuData, id: sku.id, revision: (await db.sku.findUniqueOrThrow({ where: { id: sku.id } })).updatedAt.toISOString(), ...extra,
    });
    await expect(saveSku({ saleEnabled: true })).rejects.toMatchObject({ status: 409 });
    const now = new Date();
    const later = new Date(now.getTime() + 60_000);
    const offerData = {
      skuId: sku.id, supplierId: supplierRow.id, label: "测试供货", status: "CONFIRMED", costCents: 8500,
      authorization: "VERIFIED", authorizationRef: "INTERNAL.OFFER.EVIDENCE", leadTime: "两个工作日",
      validFrom: new Date(now.getTime() - 60_000).toISOString(), validUntil: later.toISOString(),
    };
    const offer = await writeAdmin(ops, "offers", { ...offerData, costCents: 8501 });
    const updateOffer = async (extra: Record<string, unknown>) => writeAdmin(ops, "offers", {
      ...offerData, id: offer.id, revision: (await db.supplierOffer.findUniqueOrThrow({ where: { id: offer.id } })).updatedAt.toISOString(), ...extra,
    });
    await expect(saveSku({ saleEnabled: true })).rejects.toMatchObject({ status: 409 });
    await updateOffer({ authorization: "PENDING", authorizationRef: "" });
    await expect(saveSku({ saleEnabled: true })).rejects.toMatchObject({ status: 409 });
    await updateOffer({});
    await saveSku({ saleEnabled: true });
    const saveProduct = async (extra: Record<string, unknown>) => writeAdmin(ops, "products", {
      ...productData, id: product.id, revision: (await db.product.findUniqueOrThrow({ where: { id: product.id } })).updatedAt.toISOString(), ...extra,
    });
    await saveProduct({ status: "ACTIVE", name: "更新后的公开商品" });
    const catalog = await publicCatalog(now);
    expect(catalog.products[0]).toMatchObject({
      name: "更新后的公开商品", category: `${prefix}-child`, detailMedia: ["/market/video.webp"],
      skus: [{ price: { mode: "fixed", cents: 10000 } }],
    });
    const serialized = JSON.stringify(catalog);
    expect(serialized).not.toMatch(/:8500(?:[,}]|$)|INTERNAL\.|costCents|authorizationRef|supplierId/);
    expect((await publicCatalog(later)).products[0].skus[0].price.mode).toBe("quote");
    await updateOffer({ status: "PAUSED" });
    expect((await publicCatalog()).products[0].skus[0].price.mode).toBe("quote");
    await saveProduct({ status: "PAUSED" });
    expect((await publicCatalog()).products).toHaveLength(0);
    await saveProduct({ status: "ARCHIVED" });
    expect((await db.auditLog.findMany({ where: { entityId: product.id }, select: { action: true } })).map((entry) => entry.action))
      .toContain("ARCHIVE");
  });

  it("04B limits official statement review to FINANCE and authorized ADMIN, and deduplicates concurrent confirmations", async () => {
    const placed = await paymentFixture();
    const { order, tag, buyer } = placed;
    const users = await Promise.all((["FINANCE", "OPS", "ADMIN"] as const).map((role, index) =>
      db.user.create({ data: {
        id: index === 2 ? "manual-test-authorized-admin" : undefined, name: role, email: `${tag}-${index}@example.test`, role,
      } })));
    const input: ManualInput = {
      orderId: order.id, orderNumber: order.number, merchantRef: "test-merchant", externalRef: `${tag}-statement`,
      state: "SUCCEEDED", amountCents: order.totalCents, currencyCode: "CNY", receivedAt: new Date().toISOString(),
      evidenceType: "BANK_STATEMENT", evidenceRef: "BANK-FIXTURE-REF", attested: true,
    };
    for (const actorId of [buyer.id, users[1].id, admin]) {
      await expect(verifyMerchantStatement(actorId, input)).rejects.toMatchObject({ status: 403 });
    }
    await expect(verifyMerchantStatement(users[0].id, { ...input, evidenceType: "CUSTOMER_SCREENSHOT" } as never))
      .rejects.toMatchObject({ status: 400 });
    expect(await db.paymentEvent.count({ where: { orderId: order.id } })).toBe(0);
    expect(await db.procurement.count({ where: { orderId: order.id } })).toBe(0);

    const results = await Promise.all(Array.from({ length: 16 }, (_, index) =>
      verifyMerchantStatement(index % 2 ? users[0].id : users[2].id, input)));
    expect(results.filter(({ replayed }) => !replayed)).toHaveLength(1);
    expect(results.every(({ outcome }) => outcome === "VERIFIED")).toBe(true);
    const event = await db.paymentEvent.findFirstOrThrow({ where: { orderId: order.id } });
    expect(event.evidenceRef).toBe("BANK-FIXTURE-REF");
    expect([users[0].id, users[2].id]).toContain(event.reviewerId);
    expect(await db.paymentReceipt.count({ where: { firstEvent: { orderId: order.id } } })).toBe(1);
    expect(await db.procurement.count({ where: { orderId: order.id } })).toBe(1);
    expect(await db.auditLog.count({ where: { entity: "payments", entityId: event.id } })).toBe(1);
  });

  it("preserves formal actual spend when costs rise after claim without merging simulated amounts", async () => {
    const { order, offer, tag } = await paymentFixture();
    await verifyMerchantStatement(finance, {
      orderId: order.id, orderNumber: order.number, merchantRef: "test-merchant", externalRef: `${tag}-formal`,
      state: "SUCCEEDED", amountCents: order.totalCents, currencyCode: "CNY", receivedAt: new Date().toISOString(),
      evidenceType: "BANK_STATEMENT", evidenceRef: "TEST-FORMAL-RECEIPT", attested: true,
    });
    await confirmPurchaseFunding(finance, order.id, {
      bankReference: `${tag}-bank-authorization`, settlementRef: `${tag}-channel-settlement`, settledCents: order.totalCents,
      confirmedCents: 6_000, refundReserveCents: 1_000, expiresAt: new Date(Date.now() + 300_000).toISOString(), attested: true,
    });
    const started = await updateProcurement(ops, order.id, { action: "claim", offerId: offer.id, requestId: randomUUID() });
    expect(started).toMatchObject({ status: "PROCESSING" });
    await db.supplierOffer.update({ where: { id: offer.id }, data: { costCents: 4900 } });
    const confirmed = await updateProcurement(ops, order.id, {
      action: "confirm", attemptId: started.attemptId!, actualCostCents: 4900, externalOrderRef: `${tag}-supplier`,
      evidenceRef: "TEST-OUTGOING-RECEIPT", eta: new Date().toISOString(), attested: true,
    });
    expect(confirmed).toMatchObject({ status: "ON_HOLD" });
    expect(await db.procurement.findUnique({ where: { orderId: order.id } })).toMatchObject({
      actualCostCents: 4900, holdReason: "SPEND_EXCEPTION",
    });
    expect(await db.procurementAttempt.findUnique({ where: { id: started.attemptId } })).toMatchObject({
      plannedCostCents: 4000, actualCostCents: 4900, simulated: false,
    });
  });

  it("requires approved finance and independent formal channel evidence to credit a manual refund", async () => {
    const { order, buyer, tag } = await paymentFixture();
    const originalExternalRef = `${tag}-manual-paid`;
    await verifyMerchantStatement(finance, {
      orderId: order.id, orderNumber: order.number, merchantRef: "test-merchant", externalRef: originalExternalRef,
      state: "SUCCEEDED", amountCents: order.totalCents, currencyCode: "CNY", receivedAt: new Date().toISOString(),
      evidenceType: "BANK_STATEMENT", evidenceRef: "TEST-ONLY-PAID", attested: true,
    });
    const { id } = await requestRefundReview(buyer.id, order.id, { reason: "QUALITY" });
    const input = { action: "approve", note: "隔离正式商户演示审批" } as const;
    await expect(decideRefund(admin, id, input)).rejects.toMatchObject({ status: 403 });
    await decideRefund(finance, id, input);
    const requestKey = randomUUID();
    await executeRefund(finance, id, requestKey);
    expect(await db.refund.findUnique({ where: { id } })).toMatchObject({ status: "PROCESSING" });
    expect(await db.refundTransfer.count({ where: { refundId: id } })).toBe(0);
    const observed = {
      requestKey, orderId: order.id, originalExternalRef, merchantRef: "test-merchant", externalRef: `${tag}-formal-refund`,
      amountCents: order.totalCents, currencyCode: "CNY", status: "SUCCEEDED", occurredAt: new Date().toISOString(),
    } as const;
    await expect(verifyManualRefund(ops, id, observed, "TEST-OFFICIAL-STATEMENT")).rejects.toMatchObject({ status: 403 });
    await verifyManualRefund(finance, id, { ...observed, merchantRef: "wrong-merchant" }, "TEST-OFFICIAL-STATEMENT");
    expect(await db.refundTransfer.count({ where: { refundId: id } })).toBe(0);
    const listed = await db.user.findUniqueOrThrow({ where: { id: "manual-test-authorized-admin" } });
    await verifyManualRefund(listed.id, id, observed, "TEST-OFFICIAL-STATEMENT");
    expect(await db.refund.findUnique({ where: { id } })).toMatchObject({ status: "SUCCEEDED", simulated: false });
    expect(await db.refundTransfer.count({ where: { refundId: id, credited: true, simulated: false } })).toBe(1);
  });
});
