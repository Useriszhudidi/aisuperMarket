import { randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { createManagedUser } from "../../src/lib/auth/accounts";
import { db } from "../../src/lib/db";

const origin = "http://127.0.0.1:3213";
const token = randomBytes(5).toString("hex");
const password = randomBytes(18).toString("hex");
const email = (name: string) => `payments-${token}-${name}@example.test`;

async function login(page: Page, name: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill(email(name));
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人中心", exact: true })).toBeVisible();
}

async function shot(page: Page, name: string) {
  const root = process.env.STAGE04B_SHOTS;
  if (!root) return;
  await mkdir(root, { recursive: true });
  await page.screenshot({ path: join(root, name), fullPage: true, caret: "initial", animations: "disabled" });
}

test.beforeAll(async () => {
  await db.rateLimit.deleteMany();
  const passwordHash = await hashPassword(password);
  for (const [name, role] of [["buyer", "CUSTOMER"], ["other", "CUSTOMER"], ["finance", "FINANCE"], ["ops", "OPS"]] as const) {
    await createManagedUser(db, { name: `支付验收 ${name}`, email: email(name), passwordHash, role, status: "ACTIVE" });
  }
});
test.afterAll(async () => { await db.$disconnect(); });

test("login, checkout, signed mock payment and staff queue produce exactly one task", async ({ page, browser }) => {
  await login(page, "buyer");
  await page.goto("/product/demo-document-assistant");
  await page.getByRole("link", { name: "前往结账" }).click();
  await page.getByRole("checkbox", { name: /已核对总价/ }).check();
  await page.getByRole("button", { name: "提交订单" }).click();
  await expect(page.getByRole("heading", { name: "订单详情" })).toBeVisible();
  await expect(page.getByText("待付款", { exact: true })).toBeVisible();
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const order = await db.order.findUniqueOrThrow({ where: { id } });
  expect(await db.procurement.count({ where: { orderId: id } })).toBe(0);

  const invalidCallback = await page.request.post("/api/payments/mock/notification", {
    data: { orderId: id, state: "SUCCEEDED" }, headers: { "x-mock-signature": randomUUID().replaceAll("-", "").repeat(2) },
  });
  expect(invalidCallback.status()).toBe(403);
  expect(await db.payment.count({ where: { orderId: id } })).toBe(0);

  const other = await browser.newPage();
  try {
    await login(other, "other");
    expect((await other.request.post(`/api/orders/${id}/payment/mock`, { headers: { Origin: origin } })).status()).toBe(404);
    await other.goto(`/account/orders/${id}/payment`);
    await expect(other.getByRole("heading", { name: "找不到此页面" })).toBeVisible();
  } finally { await other.close(); }

  await page.getByRole("button", { name: "模拟支付（开发）" }).click();
  await expect(page.getByRole("heading", { name: "付款结果" })).toBeVisible();
  await expect(page.getByText("已付款待采购", { exact: true })).toBeVisible();
  await expect(page.getByText("开发模拟 · 无实际收款。", { exact: true })).toBeVisible();
  expect(await db.payment.count({ where: { orderId: id, status: "SUCCEEDED" } })).toBe(1);
  const repeats = await Promise.all(Array.from({ length: 6 }, () =>
    page.request.post(`/api/orders/${id}/payment/mock`, { headers: { Origin: origin } })));
  expect(repeats.every((response) => response.ok())).toBe(true);
  expect(await db.procurement.count({ where: { orderId: id } })).toBe(1);
  expect(await db.paymentReceipt.count({ where: { firstEvent: { orderId: id } } })).toBe(1);
  await shot(page, "payment-result-1440.png");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await shot(page, "payment-result-390.png");

  const finance = await browser.newPage();
  try {
    await login(finance, "finance");
    await finance.goto("/admin/payments");
    await expect(finance.getByRole("heading", { name: "支付管理" })).toBeVisible();
    await expect(finance.getByRole("row").filter({ hasText: order.number })).toContainText("已核验到账");
    await shot(finance, "admin-payments-1440.png");
    await finance.getByRole("link", { name: "采购任务" }).click();
    await expect(finance.getByRole("heading", { name: "采购任务" })).toBeVisible();
    const matching = finance.getByRole("row").filter({ hasText: order.number });
    await expect(matching).toHaveCount(1);
    await expect(matching).toContainText("待采购");
    await shot(finance, "admin-procurement-1440.png");
  } finally { await finance.close(); }

  const ops = await browser.newPage();
  try {
    await login(ops, "ops");
    await ops.goto("/admin/payments");
    await expect(ops.getByRole("heading", { name: "个人中心" })).toBeVisible();
    expect((await ops.request.post("/api/payments/manual/verify", { headers: { Origin: origin }, data: {} })).status()).toBe(404);
  } finally { await ops.close(); }
});
