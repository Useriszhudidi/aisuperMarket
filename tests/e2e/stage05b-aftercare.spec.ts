import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect as playwrightExpect, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { createManagedUser } from "../../src/lib/auth/accounts";
import { db } from "../../src/lib/db";

const expect = playwrightExpect.configure({ timeout: 20_000 });
const token = randomBytes(5).toString("hex");
const password = randomBytes(20).toString("hex");
const email = (name: string) => `aftercare-${token}-${name}@example.test`;
const subject = "整单退款 · 隔离验收";

async function login(page: Page, name: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill(email(name));
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人中心", exact: true })).toBeVisible();
}

async function shot(page: Page, name: string) {
  const directory = process.env.STAGE05B_SHOTS;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, name), fullPage: true, animations: "disabled" });
}

test.beforeAll(async () => {
  await db.rateLimit.deleteMany();
  const passwordHash = await hashPassword(password);
  for (const [name, role] of [["buyer", "CUSTOMER"], ["other", "CUSTOMER"], ["ops", "OPS"], ["finance", "FINANCE"]] as const) {
    await createManagedUser(db, { name: `售后演示 ${name}`, email: email(name), passwordHash, role, status: "ACTIVE" });
  }
});
test.afterAll(async () => { await db.$disconnect(); });

test("records support, approves a full refund and verifies the simulated channel result", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await login(page, "buyer");
  await page.goto("/product/demo-service-workflow");
  await page.getByRole("link", { name: "前往结账" }).click();
  await page.getByRole("checkbox", { name: /已核对总价/ }).check();
  await page.getByRole("button", { name: "提交订单" }).click();
  await expect(page.getByRole("heading", { name: "订单详情" })).toBeVisible();
  const orderUrl = new URL(page.url()).pathname;
  const orderId = orderUrl.split("/").at(-1)!;
  const order = await db.order.findUniqueOrThrow({ where: { id: orderId } });
  await page.getByRole("button", { name: "模拟支付（开发）" }).click();
  await expect(page.getByText("已付款待采购", { exact: true })).toBeVisible();
  await page.goto(orderUrl);
  await page.getByRole("link", { name: "申请整单退款" }).click();
  await page.getByLabel("工单标题").fill(subject);
  await page.getByLabel("问题说明").fill("开发模拟售后，申请核查原订单的整单退款。");
  await page.getByRole("button", { name: "提交售后工单" }).click();
  await expect(page.getByRole("heading", { name: "售后详情" })).toBeVisible();
  const ticketUrl = new URL(page.url()).pathname;
  const ticketId = ticketUrl.split("/").at(-1)!;
  const refund = await db.refund.findUniqueOrThrow({ where: { ticketId } });
  expect(refund.amountCents).toBe(order.totalCents);
  await shot(page, "customer-refund-request-1440.png");

  const denied = await browser.newPage();
  try {
    await login(denied, "other");
    await denied.goto(ticketUrl);
    await expect(denied.getByRole("heading", { name: "找不到此页面" })).toBeVisible();
  } finally { await denied.close(); }

  const ops = await browser.newPage();
  try {
    await login(ops, "ops");
    await ops.goto(`/admin/support/${ticketId}`);
    await ops.getByRole("button", { name: "领取工单" }).click();
    await ops.getByLabel("客户可见回复").fill("正在核对演示订单的原始入账。");
    await ops.getByRole("button", { name: "回复客户" }).click();
    await expect(ops.getByText("正在核对演示订单的原始入账。")).toBeVisible();
    await shot(ops, "support-workbench-1440.png");
    await ops.getByRole("link", { name: "查看退款处理" }).click();
    await expect(ops.getByRole("heading", { name: "退款详情" })).toBeVisible();
    await expect(ops.getByRole("button", { name: "批准整单退款" })).toHaveCount(0);
  } finally { await ops.close(); }

  const finance = await browser.newPage();
  try {
    await login(finance, "finance");
    await finance.goto("/admin/refunds");
    await finance.getByRole("link", { name: order.number }).click();
    await finance.getByLabel("审批依据（内部）").fill("DEMO-INTERNAL-REVIEW");
    await finance.getByRole("button", { name: "批准整单退款" }).click();
    await expect(finance.getByRole("button", { name: "执行模拟退款" })).toBeVisible();
    await finance.getByRole("button", { name: "执行模拟退款" }).click();
    await expect(finance.getByText("已核验实退", { exact: true })).toBeVisible();
    await shot(finance, "finance-confirmed-refund-1440.png");
  } finally { await finance.close(); }

  await page.goto(ticketUrl);
  await expect(page.getByRole("heading", { name: "退款进度" })).toBeVisible();
  await expect(page.getByText("已退款", { exact: true }).first()).toBeVisible();
  expect(await page.content()).not.toContain("DEMO-INTERNAL-REVIEW");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await shot(page, "customer-refunded-390.png");
  await page.goto(orderUrl);
  await expect(page.getByText("已退款", { exact: true }).first()).toBeVisible();
  expect(await db.refundTransfer.count({ where: { refundId: refund.id, credited: true } })).toBe(1);
});
