import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect as playwrightExpect, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { createManagedUser } from "../../src/lib/auth/accounts";
import { db } from "../../src/lib/db";

const expect = playwrightExpect.configure({ timeout: 20_000 });
const token = randomBytes(5).toString("hex");
const password = randomBytes(18).toString("hex");
const material = "DEMO-MATERIAL-05A-受保护资源";
const email = (name: string) => `fulfillment-${token}-${name}@example.test`;

async function login(page: Page, user: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill(email(user));
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人中心", exact: true })).toBeVisible();
}
async function shot(page: Page, basename: string) {
  const folder = process.env.STAGE05A_SHOTS;
  if (!folder) return;
  await mkdir(folder, { recursive: true });
  await page.screenshot({ path: join(folder, basename), fullPage: true, animations: "disabled" });
}
test.beforeAll(async () => {
  await db.rateLimit.deleteMany();
  const passwordHash = await hashPassword(password);
  for (const [name, role] of [["buyer", "CUSTOMER"], ["other", "CUSTOMER"], ["ops", "OPS"], ["finance", "FINANCE"]] as const) {
    await createManagedUser(db, { name: `履约演示 ${name}`, email: email(name), passwordHash, role, status: "ACTIVE" });
  }
});
test.afterAll(async () => { await db.$disconnect(); });

test("checkout, simulated procurement, encrypted delivery and customer acceptance", async ({ page, browser }) => {
  test.setTimeout(100_000);
  await login(page, "buyer");
  await page.goto("/product/demo-service-workflow");
  await page.getByRole("link", { name: "前往结账" }).click();
  await page.getByRole("checkbox", { name: /已核对总价/ }).check();
  await page.getByRole("button", { name: "提交订单" }).click();
  await expect(page.getByRole("heading", { name: "订单详情" })).toBeVisible();
  const orderUrl = new URL(page.url()).pathname;
  const id = orderUrl.split("/").at(-1)!;
  const order = await db.order.findUniqueOrThrow({ where: { id } });
  expect(await db.procurement.count({ where: { orderId: id } })).toBe(0);
  await page.getByRole("button", { name: "模拟支付（开发）" }).click();
  await expect(page.getByText("已付款待采购", { exact: true })).toBeVisible();

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const ops = await context.newPage();
    await login(ops, "ops");
    await ops.goto("/admin/procurement?status=PENDING");
    await ops.getByRole("link", { name: order.number, exact: true }).click();
    await expect(ops.getByRole("heading", { name: "采购详情" })).toBeVisible();
    await shot(ops, "procurement-claim-1440.png");
    const [claimed] = await Promise.all([
      ops.waitForResponse((response) => response.url().endsWith("/procurement") && response.request().method() === "POST"),
      ops.getByRole("button", { name: "领取采购任务" }).click(),
    ]);
    expect(claimed.ok()).toBe(true);
    await expect(ops.getByText("记录模拟采购", { exact: true })).toBeVisible();
    await ops.getByLabel("供应商订单号").fill(`DEMO-${token}`);
    await ops.getByLabel("模拟支出（人民币分）").fill("100");
    await ops.getByLabel("凭证引用", { exact: true }).fill("DEMO-EXPENSE-REF");
    await ops.getByLabel("预计交付时间（含时区）").fill(new Date(Date.now() + 3_600_000).toISOString());
    await ops.getByLabel("该记录仅用于开发模拟").check();
    await ops.getByRole("button", { name: "确认模拟采购" }).click();
    await expect(ops.getByRole("link", { name: "进入商品交付" })).toBeVisible();
    await shot(ops, "procurement-confirmed-1440.png");
    await ops.getByRole("link", { name: "进入商品交付" }).click();
    await expect(ops.getByRole("heading", { name: "登记商品交付" })).toBeVisible();
    await ops.getByLabel("客户可见摘要").fill("演示工作流入门资料已交付");
    await ops.getByLabel("使用及交付说明").fill("下载受保护的演示文本资料，按文档顺序阅读。");
    await ops.getByLabel("受保护数字资料（可选，文本）").fill(material);
    await ops.getByRole("button", { name: "保存交付记录" }).click();
    await expect(ops.getByText("受保护资料已保存，交付客户可主动获取。")).toBeVisible();
    await shot(ops, "admin-delivery-1440.png");
  } finally { await context.close(); }

  await page.goto(orderUrl);
  await expect(page.getByRole("heading", { name: "订单进度" })).toBeVisible();
  expect(await page.content()).not.toContain(material);
  const entry = await db.deliveryVersion.findFirstOrThrow({ where: { delivery: { orderId: id } }, select: { id: true, sealed: true } });
  expect(entry.sealed).not.toContain(material);
  const other = await browser.newPage();
  try {
    await login(other, "other");
    const response = await other.request.post(`/api/orders/${id}/fulfillment/material`, {
      headers: { Origin: "http://127.0.0.1:3213" }, data: { versionId: entry.id },
    });
    expect(response.status()).toBe(404);
    expect(await response.text()).not.toContain(material);
  } finally { await other.close(); }
  const [download] = await Promise.all([
    page.waitForEvent("download"), page.getByRole("button", { name: "下载数字资料" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("delivery-material.txt");
  const raw = await page.request.post(`/api/orders/${id}/fulfillment/material`, {
    headers: { Origin: "http://127.0.0.1:3213" }, data: { versionId: entry.id },
  });
  expect(await raw.text()).toBe(material);
  expect(raw.headers()["cache-control"]).toBe("private, no-store");
  expect(await db.procurement.findUnique({ where: { orderId: id } })).toMatchObject({ actualCostCents: null });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: "确认验收" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await shot(page, "customer-acceptance-390.png");
  await page.getByLabel("我已核对并接受本次交付").check();
  await page.getByRole("button", { name: "确认验收" }).click();
  await expect(page.getByText("已完成", { exact: true })).toBeVisible();
  expect(await db.order.findUnique({ where: { id } })).toMatchObject({ status: "COMPLETED" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await shot(page, "customer-completed-1440.png");
});
