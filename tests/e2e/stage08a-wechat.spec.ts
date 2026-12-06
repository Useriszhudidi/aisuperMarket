import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { createManagedUser } from "../../src/lib/auth/accounts";
import { db } from "../../src/lib/db";
import { weChatFixtureEnv, weChatGateway } from "../fixtures/wechat-gateway";
import { paymentFixture } from "../integration/payment-fixture";

const origin = "http://127.0.0.1:3213";
const password = randomBytes(20).toString("hex");
const stamp = randomBytes(8).toString("hex");
const email = (name: string) => `native-${stamp}-${name}@example.test`;

async function login(page: Page, name: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill(email(name));
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人中心" })).toBeVisible();
}

async function screenshot(page: Page, name: string) {
  const path = process.env.STAGE08A_SHOTS;
  if (!path) return;
  await mkdir(path, { recursive: true });
  await page.screenshot({ path: join(path, name), fullPage: true, animations: "disabled" });
}

test.afterAll(async () => { await db.$disconnect(); });

test("checkout renders the signed fixture QR and only server verification creates a purchase task", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const secret = await hashPassword(password);
  for (const name of ["buyer", "other"]) {
    await createManagedUser(db, { name: `微信契约测试 ${name}`, email: email(name), passwordHash: secret, role: "CUSTOMER", status: "ACTIVE" });
  }
  const { product } = await paymentFixture();
  await login(page, "buyer");
  await page.goto(`/product/${product.slug}`);
  await page.getByRole("link", { name: "前往结账" }).click();
  await expect(page.getByText("提交订单后可用微信扫码付款，请留意订单的付款截止时间。")).toBeVisible();
  await page.getByRole("checkbox", { name: /已核对总价/ }).check();
  await page.getByRole("button", { name: "提交订单" }).click();
  await expect(page.getByRole("heading", { name: "订单详情" })).toBeVisible({ timeout: 15_000 });
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  await page.getByRole("link", { name: "前往微信支付" }).click();
  await page.getByRole("button", { name: "获取微信支付二维码" }).click();
  const qr = page.getByRole("img", { name: "微信支付二维码" });
  await expect(qr).toBeVisible({ timeout: 15_000 });
  await expect(qr).toHaveAttribute("src", /^data:image\/png;base64,/);
  await expect(page.getByRole("term").filter({ hasText: "付款截止时间" }).first()).toBeVisible();
  expect(await db.procurement.count({ where: { orderId: id } })).toBe(0);
  await screenshot(page, "native-qr-isolated.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText("手机浏览时，请用另一台设备上的微信扫码。")).toBeVisible();
  const deadlineLabel = page.locator(".payment-summary dt").filter({ hasText: "付款截止时间" });
  expect(await deadlineLabel.evaluate((label) => {
    const text = document.createRange();
    text.selectNodeContents(label);
    return text.getClientRects().length;
  })).toBe(1);
  expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(390);
  await screenshot(page, "native-mobile-isolated.png");

  const rejected = await page.request.post("/api/payments/wechat/notification", { data: { orderId: id, state: "SUCCESS" } });
  expect(rejected.status()).toBe(401);
  expect(await db.procurement.count({ where: { orderId: id } })).toBe(0);

  const other = await browser.newPage();
  try {
    await login(other, "other");
    const forbidden = await other.request.post(`/api/orders/${id}/payment/wechat?action=check`, { headers: { Origin: origin } });
    expect(forbidden.status()).toBe(404);
  } finally { await other.close(); }

  const check = page.getByRole("button", { name: "我已付款，查询结果" });
  await expect(async () => {
    if (await check.isVisible()) await check.click();
    await expect(page.getByText("已付款待采购", { exact: true })).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 18_000 });
  await expect(qr).toHaveCount(0);
  const intent = await db.weChatPaymentIntent.findUniqueOrThrow({
    where: { orderId: id }, include: { payment: { include: { receipt: true } } },
  });
  const gateway = weChatGateway(JSON.parse(process.env.WECHAT_E2E_FIXTURE!) as ReturnType<typeof weChatFixtureEnv>);
  const receipt = intent.payment.receipt!;
  gateway.rows.set(intent.outTradeNo, {
    trade: { out_trade_no: intent.outTradeNo, description: "隔离契约测试", time_expire: intent.channelExpiresAt.toISOString(),
      amount: { total: receipt.amountCents, currency: receipt.currencyCode } },
    state: "SUCCESS", transactionId: receipt.externalRef, receivedAt: receipt.receivedAt.toISOString(),
  });
  const { raw, headers } = gateway.notification(intent.outTradeNo);
  for (const response of await Promise.all(Array.from({ length: 3 }, () => page.request.post("/api/payments/wechat/notification", {
    data: raw, headers: Object.fromEntries(headers),
  })))) expect(response.status()).toBe(204);
  expect(await db.procurement.count({ where: { orderId: id } })).toBe(1);
  expect(await db.payment.count({ where: { orderId: id, status: "SUCCEEDED", provider: "wechat_test" } })).toBe(1);
  await page.setViewportSize({ width: 1440, height: 900 });
  await screenshot(page, "native-verified-isolated.png");
});
