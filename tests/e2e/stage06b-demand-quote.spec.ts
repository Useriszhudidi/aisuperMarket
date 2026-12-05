import { randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect as playwrightExpect, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { createManagedUser } from "../../src/lib/auth/accounts";
import { db } from "../../src/lib/db";
import { quoteSupply } from "../integration/quote-fixture";

const expect = playwrightExpect.configure({ timeout: 45_000 });
const token = randomBytes(5).toString("hex");
const password = randomBytes(20).toString("hex");
const email = (name: string) => `custom-${token}-${name}@example.test`;
const origin = "http://127.0.0.1:3213";

async function login(page: Page, name: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill(email(name));
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人中心", exact: true })).toBeVisible();
}

async function shot(page: Page, filename: string, fullPage = false) {
  const folder = process.env.STAGE06B_SHOTS;
  if (!folder) return;
  await mkdir(folder, { recursive: true });
  await page.screenshot({ path: join(folder, filename), fullPage, animations: "disabled" });
}

test.beforeAll(async () => {
  await db.rateLimit.deleteMany();
  const passwordHash = await hashPassword(password);
  for (const [name, role] of [["buyer", "CUSTOMER"], ["other", "CUSTOMER"], ["ops", "OPS"], ["finance", "FINANCE"]] as const) {
    await createManagedUser(db, { name: role === "OPS" ? "演示运营" : "演示客户", email: email(name), passwordHash, role, status: "ACTIVE" });
  }
});
test.afterAll(async () => { await db.$disconnect(); });

test("submits an unmatched demand, accepts a private quote and completes the existing order fulfillment", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const supply = await quoteSupply();
  const description = "希望为火星土壤采样机器人定制工具";
  const title = "演示定制 · 采样资料处理方案";
  await login(page, "buyer");
  await page.goto("/");
  await page.getByLabel("描述你的使用需求").fill(description);
  await page.getByRole("button", { name: "帮我选" }).click();
  await expect(page.getByRole("heading", { name: "暂未匹配到商品" })).toBeVisible();
  await page.getByRole("link", { name: "进入定制需求" }).click();
  await expect(page).toHaveURL(/\/enterprise\?type=guide$/);
  const fields = page.getByRole("region", { name: "填写项目需求" });
  await expect(fields.getByLabel(/项目目标/)).toHaveValue(description);
  await fields.getByLabel("使用场景").selectOption("automation");
  await page.getByLabel("最高预算（元）").fill("250");
  await page.getByLabel("交付要求").fill("需要可验收的演示说明。");
  await page.getByLabel("我确认保存以上信息").check();
  await page.getByRole("button", { name: "提交定制需求" }).click();
  await expect(page.getByRole("heading", { name: "需求详情" })).toBeVisible();
  const demandPath = new URL(page.url()).pathname;
  const demandId = demandPath.split("/").at(-1)!;
  expect(await db.guideDemand.findUniqueOrThrow({ where: { id: demandId } })).toMatchObject({ source: "GUIDE", status: "NEW", budgetCents: 25_000 });

  const opsContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const ops = await opsContext.newPage();
    await login(ops, "ops");
    await ops.goto("/admin/demands");
    await ops.getByRole("searchbox", { name: "搜索需求" }).fill(description);
    await ops.getByRole("search", { name: "搜索需求" }).getByRole("button", { name: "搜索", exact: true }).click();
    const request = ops.getByRole("link", { name: description, exact: true }).and(ops.locator(`a[href="/admin/demands/${demandId}"]`));
    await expect(request).toBeVisible();
    await shot(ops, "01-demand-workbench-1440.png");
    await request.click();
    await expect(ops.getByRole("heading", { name: "需求详情", exact: true })).toBeVisible();
    await ops.getByRole("button", { name: "领取需求" }).click();
    await expect(ops.getByRole("combobox", { name: "供货方案", exact: true })).toBeVisible();
    await ops.getByRole("combobox", { name: "供货方案", exact: true }).selectOption(supply.offer.id);
    await ops.getByRole("button", { name: "匹配供货方案" }).click();
    await expect(ops.getByRole("heading", { name: "创建报价草稿" })).toBeVisible();
    await ops.getByLabel("报价标题").fill(title);
    await ops.getByLabel("交付范围").fill("交付一份脱敏样本整理流程和操作手册。");
    await ops.getByLabel("销售金额（元）").fill("200");
    await ops.getByLabel("交付周期").fill("五个工作日");
    await ops.getByLabel("验收标准").fill("基于五组测试样本完成导入和检索。");
    await ops.getByLabel("使用限制").fill("仅供该团队测试。");
    await ops.getByLabel("退款条款", { exact: true }).fill("按约定和消费者法定权利处理。");
    await ops.getByLabel("退款条款版本").fill("DEMO-V1");
    await ops.getByLabel("报价截止时间（北京时间）").fill(new Date(Date.now() + 3_600_000 + 8 * 3_600_000).toISOString().slice(0, 16));
    await ops.getByRole("button", { name: "创建报价草稿" }).click();
    await expect(ops.getByRole("button", { name: "发送报价" })).toBeVisible();
    await ops.getByRole("button", { name: "发送报价" }).click();
    const versions = ops.getByRole("heading", { name: "报价版本", exact: true }).locator("..");
    await expect(versions.getByText("第 1 版 · 已发送", { exact: true })).toBeVisible();
    await shot(ops, "02-demand-quote-1440.png", true);

    await page.goto(demandPath);
    await page.getByRole("link", { name: `${title} · 第 1 版` }).click();
    await expect(page.getByRole("heading", { name: "报价详情" })).toBeVisible();
    const quotePath = new URL(page.url()).pathname;
    const quoteId = quotePath.split("/").at(-1)!;
    const row = await db.quoteVersion.findUniqueOrThrow({ where: { id: quoteId }, include: { privateSku: { include: { product: true } } } });
    expect(await page.content()).not.toMatch(/隔离供应商资料|estimatedCostCents|private-quote-/);
    expect(await db.order.count({ where: { quoteVersionId: quoteId } })).toBe(0);
    await shot(page, "03-customer-quote-1440.png");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await shot(page, "04-customer-quote-390.png", true);

    const other = await browser.newPage();
    try {
      await login(other, "other");
      const response = await other.request.post(`/api/quotes/${quoteId}/accept`, {
        headers: { Origin: origin }, data: { confirmation: "0".repeat(64), accepted: true },
      });
      expect(response.status()).toBe(404);
      await other.goto(`/product/${row.privateSku?.product.slug}`);
      await expect(other.getByRole("heading", { name: title })).toHaveCount(0);
      await other.goto(`/checkout/${row.privateSkuId}`);
      await expect(other.getByRole("button", { name: "提交订单" })).toHaveCount(0);
    } finally { await other.close(); }
    const finance = await browser.newPage();
    try {
      await login(finance, "finance");
      const denied = await finance.request.post(`/api/admin/demands/${demandId}/action`, {
        headers: { Origin: origin }, data: { action: "followup", note: "范围外更新" },
      });
      expect(denied.status()).toBe(403);
    } finally { await finance.close(); }

    await page.getByLabel(/我已核对金额/).check();
    await page.getByRole("button", { name: "接受报价并创建订单" }).click();
    await expect(page.getByRole("heading", { name: "订单详情" })).toBeVisible();
    const orderPath = new URL(page.url()).pathname;
    const orderId = orderPath.split("/").at(-1)!;
    expect(await db.procurement.count({ where: { orderId } })).toBe(0);
    await page.getByRole("button", { name: "模拟支付（开发）" }).click();
    await expect(page.getByText("已付款待采购", { exact: true })).toBeVisible();
    expect(await db.procurement.count({ where: { orderId } })).toBe(1);

    const order = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    await ops.goto(`/admin/procurement?q=${encodeURIComponent(order.number)}`);
    await ops.getByRole("link", { name: order.number, exact: true }).click();
    await ops.getByRole("button", { name: "领取采购任务" }).click();
    await expect(ops.getByText("记录模拟采购", { exact: true })).toBeVisible();
    await ops.getByLabel("供应商订单号").fill(`DEMO-06B-${randomUUID()}`);
    await ops.getByLabel("模拟支出（人民币分）").fill("11000");
    await ops.getByLabel("凭证引用", { exact: true }).fill("DEMO-06B-PROCUREMENT");
    await ops.getByLabel("预计交付时间（含时区）").fill(new Date(Date.now() + 3_600_000).toISOString());
    await ops.getByLabel("该记录仅用于开发模拟").check();
    await ops.getByRole("button", { name: "确认模拟采购" }).click();
    await ops.getByRole("link", { name: "进入商品交付" }).click();
    await ops.getByLabel("交付阶段").selectOption("HANDOVER");
    await ops.getByLabel("客户可见摘要").fill("演示定制方案已完成交付。");
    await ops.getByLabel("使用及交付说明").fill("请按五组脱敏样本验证导入和检索。");
    await ops.getByRole("button", { name: "保存交付记录" }).click();
    await expect(ops.getByText("演示定制方案已完成交付。", { exact: true })).toBeVisible();

    await page.goto(orderPath);
    await page.getByLabel("我已核对并接受本次交付").check();
    await page.getByRole("button", { name: "确认验收" }).click();
    await expect(page.getByText("已完成", { exact: true })).toBeVisible();
    expect(await db.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({ status: "COMPLETED", quoteVersionId: quoteId });
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot(page, "05-converted-order-1440.png");
    await ops.goto("/admin/quotes?status=ACCEPTED");
    await expect(ops.getByText("已完成", { exact: false })).toBeVisible();
  } finally { await opsContext.close(); }
});
