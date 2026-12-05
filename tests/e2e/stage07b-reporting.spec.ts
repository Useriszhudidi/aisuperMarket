import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect as playwrightExpect, request as requestContext, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { createManagedUser } from "../../src/lib/auth/accounts";
import { db } from "../../src/lib/db";
import { createDemand, changeDemand } from "../../src/server/demands/write";
import { acceptQuote, createQuoteDraft, publishQuote, quoteConfirmation } from "../../src/server/demands/quotes";
import { quoteDraft, quoteSupply } from "../integration/quote-fixture";
import { abnormalReceipt, reportOrder, reportRefund } from "../integration/reporting-fixture";

const password = randomBytes(20).toString("hex");
const tag = randomBytes(5).toString("hex");
const email = (name: string) => `report-${tag}-${name}@example.test`;
const expect = playwrightExpect.configure({ timeout: 40_000 });
const origin = "http://127.0.0.1:3213";
const scope = "period=today&scope=DEMO";
const exportPath = `/api/admin/reports/sales?${scope}`;
const id: Record<string, string> = {};
let orderNumber = "";

async function login(page: Page, role: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill(email(role));
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人中心", exact: true })).toBeVisible();
}

async function shot(page: Page, basename: string, section?: string) {
  const folder = process.env.STAGE07B_SHOTS;
  if (!folder) return;
  await mkdir(folder, { recursive: true });
  if (section) await page.locator(section).screenshot({ path: join(folder, basename), animations: "disabled" });
  else await page.screenshot({ path: join(folder, basename), animations: "disabled" });
}

test.beforeAll(async () => {
  await db.rateLimit.deleteMany();
  const hash = await hashPassword(password);
  for (const [name, role] of [["ops", "OPS"], ["admin", "ADMIN"], ["finance", "FINANCE"], ["buyer", "CUSTOMER"]] as const) {
    id[name] = (await createManagedUser(db, { name: `报表验收 ${role}`, email: email(name), passwordHash: hash,
      status: "ACTIVE", role, isDemo: name === "buyer" })).id;
  }
  const placed = new Date(Date.now() - 10 * 60_000);
  const paid = new Date(+placed + 60_000);
  const spend = new Date(+paid + 60_000);
  const at = new Date(+spend + 7 * 60_000);
  const fixture = await reportOrder({ placed, pay: paid, amount: 21_800, demo: true, itemName: "=1+1 报表验收品",
    cost: 8700, expenseDate: spend, fee: 200, delivered: true, buyerId: id.buyer });
  orderNumber = fixture.order.number;
  await reportRefund(fixture, at, { recovered: 5000, fee: 100, abnormal: true });
  await abnormalReceipt(fixture, "DUPLICATE_PAYMENT", 1000, "CNY", at);
  const supply = await quoteSupply();
  const demand = await createDemand(id.buyer, { requestId: randomUUID(), source: "GUIDE", description: "希望定制一套演示知识库工具", confirmed: true });
  await changeDemand(id.ops, demand.id, { action: "claim" }, true);
  await changeDemand(id.ops, demand.id, { action: "match", offerId: supply.offer.id }, true);
  const draft = await createQuoteDraft(id.ops, demand.id, quoteDraft({ amountCents: 24_000 }));
  await publishQuote(id.ops, draft.id);
  const v = await db.quoteVersion.findUniqueOrThrow({ where: { id: draft.id } });
  const order = await acceptQuote(id.buyer, v.id, { confirmation: quoteConfirmation(id.buyer, v), accepted: true });
  const api = await requestContext.newContext({ baseURL: origin, extraHTTPHeaders: { Origin: origin } });
  try {
    expect((await api.post("/api/auth/sign-in/email", { data: { email: email("buyer"), password } })).ok()).toBe(true);
    expect((await api.post(`/api/orders/${order.id}/payment/mock`, { data: {} })).ok()).toBe(true);
  } finally { await api.dispose(); }
});
test.afterAll(() => db.$disconnect());

test("admin can inspect the cohort funnel and finance can follow and export audited source data", async ({ page, browser }) => {
  test.setTimeout(210_000);
  await login(page, "admin");
  await page.goto(`/admin/analytics?${scope}`);
  await expect(page.getByRole("heading", { name: "经营总览", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "需求成交漏斗" })).toBeVisible();
  await expect(page.locator("#demand-funnel").getByText("可信已付款", { exact: true })).toBeVisible();
  await shot(page, "01-business-overview-1440.png");
  await shot(page, "03-demand-funnel-1440.png", "#demand-funnel");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await shot(page, "04-business-overview-390.png");

  const finance = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await login(finance, "finance");
    await finance.goto(`/admin/finance?${scope}`);
    await expect(finance.getByRole("heading", { name: "财务报表", exact: true })).toBeVisible();
    await expect(finance.getByText("已核验有效成交收款", { exact: true })).toBeVisible();
    await expect(finance.getByText("USD 最小币值单位", { exact: false }).first()).toBeVisible();
    await expect(finance.getByText("统计不完整", { exact: false }).last()).toBeVisible();
    await shot(finance, "02-finance-report-1440.png");
    await finance.goto(`/admin/finance/orders?${scope}&state=paid&q=${orderNumber}`);
    await expect(finance.getByRole("link", { name: orderNumber, exact: true })).toBeVisible();
    await expect(finance.getByText("¥218.00 / ¥218.00", { exact: true })).toBeVisible();
    const [download] = await Promise.all([finance.waitForEvent("download"), finance.getByRole("button", { name: "导出订单财务 CSV" }).click()]);
    expect(download.suggestedFilename()).toMatch(/^orders-demo-/);
    const content = await readFile((await download.path())!, "utf8");
    expect(content).toContain(orderNumber);
    expect(content).not.toMatch(/example\.test|ISOLATED-TEST-ONLY/);
    const sales = await finance.request.post(exportPath, { headers: { Origin: origin } });
    expect(sales.status()).toBe(200);
    expect(sales.headers()["cache-control"]).toBe("private, no-store");
    expect(await sales.text()).toContain(`"'=1+1 报表验收品"`);
    expect(await db.auditLog.count({ where: { actorId: id.finance, entity: "report-export" } })).toBe(2);
    await finance.goto(`/admin/finance/reconciliation?${scope}&kind=DUPLICATE_PAYMENT`);
    await expect(finance.getByRole("table").getByText("重复付款", { exact: true }).first()).toBeVisible();
  } finally { await finance.close(); }
});

test("operations and customer requests cannot obtain financial exports", async ({ page, browser }) => {
  test.setTimeout(180_000);
  expect((await page.request.post(exportPath, { headers: { Origin: origin } })).status()).toBe(401);
  await login(page, "ops");
  await page.goto(`/admin/analytics?${scope}`);
  await expect(page.getByRole("heading", { name: "经营总览", exact: true })).toBeVisible();
  await expect(page.getByText("交易贡献结余", { exact: true })).toHaveCount(0);
  await expect(page.getByText("成交客单价", { exact: true })).toHaveCount(0);
  expect((await page.request.post(exportPath, { headers: { Origin: origin } })).status()).toBe(403);
  await page.goto("/admin/finance");
  await expect(page).toHaveURL(/\/account$/);
  const buyer = await browser.newPage();
  try {
    await login(buyer, "buyer");
    await buyer.goto("/admin/analytics");
    await expect(buyer).toHaveURL(/\/account$/);
    expect((await buyer.request.post(exportPath, { headers: { Origin: origin } })).status()).toBe(403);
  } finally { await buyer.close(); }
});
