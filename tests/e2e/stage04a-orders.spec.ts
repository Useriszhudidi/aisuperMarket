import { randomBytes } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { createManagedUser } from "../../src/lib/auth/accounts";
import { db } from "../../src/lib/db";
import type { CheckoutInput } from "../../src/lib/orders/validation";

const origin = "http://127.0.0.1:3213";
const token = randomBytes(5).toString("hex");
const password = randomBytes(18).toString("hex");
const mailbox = (role: string) => `order-${token}-${role}@example.test`;
const post = (api: APIRequestContext, path: string, data?: unknown) => api.post(path, { headers: { Origin: origin }, data });

async function signIn(page: Page, role: string) {
  const login = await post(page.request, "/api/auth/sign-in/email", { email: mailbox(role), password });
  expect(login.status()).toBe(200);
}

test.beforeAll(async () => {
  // Stage 03 deliberately exhausts the same local IP counter in this isolated E2E database.
  await db.rateLimit.deleteMany();
  const passwordHash = await hashPassword(password);
  await Promise.all([["buyer", "CUSTOMER"], ["other", "CUSTOMER"], ["ops", "OPS"]].map(([label, role]) =>
    createManagedUser(db, {
      name: `订单验收 ${label}`, email: mailbox(label), passwordHash,
      role: role === "OPS" ? "OPS" : "CUSTOMER", status: "ACTIVE",
    })));
});

test.afterAll(async () => { await db.$disconnect(); });

test("creates one unpaid order, protects its owner, and cancels through the customer UI", async ({ page, browser }) => {
  await page.goto("/product/demo-document-assistant");
  await page.getByRole("link", { name: "前往结账" }).click();
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel("邮箱").fill(mailbox("buyer"));
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "确认订单", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/checkout\//);

  const action = page.getByRole("button", { name: "提交订单" });
  await expect(action).toBeDisabled();
  await page.getByRole("checkbox", { name: /已核对总价/ }).check();
  const sent = page.waitForRequest((request) => request.url().endsWith("/api/orders") && request.method() === "POST");
  await action.click();
  const input = (await sent).postDataJSON() as CheckoutInput;
  await expect(page.getByRole("heading", { name: "订单详情", exact: true })).toBeVisible();
  await expect(page.getByText("待付款", { exact: true })).toBeVisible();
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const order = await db.order.findUniqueOrThrow({ where: { id }, include: { item: true, procurement: true, payments: true } });
  expect(order.item?.quantity).toBe(1);
  expect(order.procurement).toBeNull();
  expect(order.payments).toEqual([]);

  const hacked = await post(page.request, "/api/orders", { ...input, priceCents: 1 });
  expect(hacked.status()).toBe(400);
  const replay = await post(page.request, "/api/orders", input);
  expect(replay.status()).toBe(200);
  expect(await replay.json()).toEqual({ id });
  expect(await db.order.count({ where: { buyerId: order.buyerId } })).toBe(1);

  const other = await browser.newPage();
  try {
    await signIn(other, "other");
    await other.goto(`/account/orders/${id}`);
    await expect(other.getByRole("heading", { name: "找不到此页面" })).toBeVisible();
    expect((await post(other.request, `/api/orders/${id}/cancel`)).status()).toBe(404);
    await other.goto("/admin/orders");
    await expect(other.getByRole("heading", { name: "个人中心", exact: true })).toBeVisible();
  } finally {
    await other.close();
  }

  const staff = await browser.newPage();
  try {
    await signIn(staff, "ops");
    await staff.goto("/admin/orders");
    await staff.getByRole("combobox", { name: "订单状态" }).selectOption("AWAITING_PAYMENT");
    await staff.getByRole("searchbox", { name: "搜索订单" }).fill(order.number);
    await staff.getByRole("search", { name: "搜索订单" }).getByRole("button", { name: "搜索" }).click();
    await expect(staff.getByRole("row").filter({ hasText: order.number })).toBeVisible();
    await staff.getByRole("link", { name: "查看详情" }).click();
    await expect(staff.getByRole("heading", { name: "下单快照" })).toBeVisible();
    await expect(staff.getByText("成本估计", { exact: true })).toBeVisible();
    await expect(staff.getByRole("button", { name: "取消订单" })).toHaveCount(0);
  } finally {
    await staff.close();
  }

  await expect(page.getByText("成本估计", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "取消订单" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "确认取消" }).click();
  await expect(page.getByText("已取消", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "返回我的订单" }).click();
  await expect(page.getByRole("heading", { name: "我的订单" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: order.number })).toContainText("已取消");
});

test("a changed price resets confirmation on mobile before allowing another submission", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "buyer");
  const sku = await db.sku.findFirstOrThrow({ where: { product: { slug: "demo-video-toolkit" }, priceMode: "FIXED" } });
  await page.goto(`/checkout/${sku.id}`);
  await expect(page.getByRole("heading", { name: "确认订单", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const checkbox = page.getByRole("checkbox", { name: /已核对总价/ });
  await checkbox.check();
  await db.sku.update({ where: { id: sku.id }, data: { priceCents: 7300 } });
  await page.getByRole("button", { name: "提交订单" }).click();
  await expect(page.getByText("价格或条款已变化，请刷新并重新确认。", { exact: true })).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  expect(await db.order.count({ where: { item: { skuId: sku.id } } })).toBe(0);
  await page.getByRole("button", { name: "刷新结账信息" }).click();
  await expect(page.getByText("¥73", { exact: false })).toBeVisible();
  await checkbox.check();
  await page.getByRole("button", { name: "提交订单" }).click();
  await expect(page.getByRole("heading", { name: "订单详情", exact: true })).toBeVisible();
  expect(await db.order.count({ where: { item: { skuId: sku.id }, totalCents: 7300 } })).toBe(1);
});
