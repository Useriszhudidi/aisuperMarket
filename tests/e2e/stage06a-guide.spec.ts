import { randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect as playwrightExpect, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { createManagedUser } from "../../src/lib/auth/accounts";
import { db } from "../../src/lib/db";

const expect = playwrightExpect.configure({ timeout: 20_000 });
const password = randomBytes(20).toString("hex");
const email = `guide-${randomBytes(8).toString("hex")}@example.test`;
const origin = "http://127.0.0.1:3213";
const buyerId = { current: "" };

async function shot(page: Page, name: string) {
  const folder = process.env.STAGE06A_SHOTS;
  if (!folder) return;
  await mkdir(folder, { recursive: true });
  await page.screenshot({ path: join(folder, name), fullPage: true, animations: "disabled" });
}
async function login(page: Page) {
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
}

test.beforeAll(async () => {
  const account = await createManagedUser(db, { name: "导购验收", email, passwordHash: await hashPassword(password), role: "CUSTOMER", status: "ACTIVE" });
  buyerId.current = account.id;
});
test.afterAll(async () => { await db.$disconnect(); });

test("homepage demand matches the authoritative SKU and reaches checkout", async ({ page }) => {
  test.setTimeout(80_000);
  const need = "为客服工单设计工作流，预算 150 元";
  await page.goto("/");
  await page.getByLabel("描述你的使用需求").fill(need);
  await page.getByRole("button", { name: "帮我选" }).click();
  await expect(page.getByRole("heading", { name: "需求分析" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "匹配结果" })).toBeVisible();
  await expect(page.locator(".guide-analysis").getByText("企业自动化", { exact: true })).toBeVisible();
  await expect(page.getByText("企业自动化、设计制图", { exact: true })).toHaveCount(0);
  expect(new URL(page.url()).search).toBe("");
  expect(await db.guideDemand.count()).toBe(0);
  await expect(page.getByText("单次购买金额在预算内", { exact: false }).first()).toBeVisible();
  const product = await db.product.findUniqueOrThrow({ where: { slug: "demo-service-workflow" }, include: { skus: true } });
  const card = page.getByRole("article").filter({ has: page.getByRole("heading", { name: product.name, exact: true }) });
  const details = card.getByRole("link", { name: /查看详情/ });
  await expect(details).toBeVisible();
  const path = await details.getAttribute("href");
  const skuId = new URL(path!, origin).searchParams.get("sku");
  expect(product.skus.some(({ id, priceCents }) => id === skuId && Number(priceCents) <= 15_000)).toBe(true);
  await shot(page, "guide-results-1440.png");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await shot(page, "guide-results-390.png");
  await page.getByText("高级匹配条件", { exact: false }).click();
  await page.getByLabel("单次预算上限（元，选填）").fill("100");
  await page.getByRole("button", { name: "重新匹配" }).click();
  await expect(page.locator(".guide-analysis").getByText("¥100", { exact: true })).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.getByLabel("单次预算上限（元，选填）").fill("150");
  await page.getByRole("button", { name: "重新匹配" }).click();
  await expect(details).toBeVisible();
  await details.click();
  await expect(page.getByRole("heading", { name: product.name, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "前往结账" }).click();
  await expect(page).toHaveURL(/\/login\?next=/);
  await login(page);
  await expect(page.getByRole("heading", { name: "确认订单" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/checkout/${skuId}$`));
  await page.getByRole("checkbox", { name: /已核对总价/ }).check();
  await page.getByRole("button", { name: "提交订单" }).click();
  await expect(page.getByText("付款截止时间", { exact: true })).toBeVisible();
});

test("adjusts conditions, carries an unmatched draft to customization and only saves confirmed personal requests", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/request");
  await page.getByRole("button", { name: "整理会议纪要", exact: true }).click();
  await expect(page.getByLabel("你希望完成什么？")).toHaveValue(/会议录音/);
  await page.getByText("高级匹配条件", { exact: false }).click();
  await page.getByLabel("单次预算上限（元，选填）").fill("0");
  await page.getByRole("button", { name: "匹配商品" }).click();
  await expect(page.getByRole("heading", { name: "暂未匹配到商品" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "guide-no-matches-390.png");
  await page.getByRole("link", { name: "进入定制需求" }).click();
  await expect(page.getByRole("heading", { name: "企业 AI 定制" })).toBeVisible();
  await expect(page.getByLabel(/项目目标/)).toHaveValue(/会议录音/);
  expect(await db.guideDemand.count()).toBe(0);

  const anonymous = await page.request.post("/api/guide/demand", { headers: { Origin: origin }, data: {
    intent: "个人订制小型机器人", audience: "personal", confirmed: true, requestId: randomUUID(),
  } });
  expect(anonymous.status()).toBe(401);
  await page.goto("/login?next=%2Frequest");
  await login(page);
  await expect(page.getByRole("heading", { name: "AI 需求导购", exact: true })).toBeVisible();
  await page.getByLabel("你希望完成什么？").fill("个人使用的火星土壤采样机器人");
  await page.getByText("高级匹配条件", { exact: false }).click();
  await page.getByLabel("用途（选填）").selectOption("personal");
  await page.getByRole("button", { name: "匹配商品" }).click();
  await expect(page.getByRole("heading", { name: "暂未匹配到商品" })).toBeVisible();
  expect(await db.guideDemand.count()).toBe(0);
  await page.getByRole("checkbox", { name: /我确认保存本次描述/ }).check();
  await page.getByRole("button", { name: "提交个人定制需求" }).click();
  await expect(page.getByText("个人定制需求已提交", { exact: false })).toBeVisible();
  expect(await db.guideDemand.findMany({ where: { buyerId: buyerId.current } })).toMatchObject([
    { description: "个人使用的火星土壤采样机器人" },
  ]);
});
