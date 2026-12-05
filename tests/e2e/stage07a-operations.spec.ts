import { randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect as playwrightExpect, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { createManagedUser } from "../../src/lib/auth/accounts";
import { db } from "../../src/lib/db";
import { createDemand } from "../../src/server/demands/write";
import { quoteSupply } from "../integration/quote-fixture";

const expect = playwrightExpect.configure({ timeout: 40_000 });
const token = randomBytes(5).toString("hex");
const password = randomBytes(20).toString("hex");
const email = (name: string) => `ops-qa-${name}-${token}@example.test`;
const origin = "http://127.0.0.1:3213";
const description = "演示企业希望定制会议知识库";
const accountName = "演示运营客户";
const accounts: Record<string, string> = {};

async function login(page: Page, name: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill(email(name));
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人中心", exact: true })).toBeVisible();
}

async function shot(page: Page, filename: string, fullPage = false) {
  const folder = process.env.STAGE07A_SHOTS;
  if (!folder) return;
  await mkdir(folder, { recursive: true });
  await page.screenshot({ path: join(folder, filename), fullPage, animations: "disabled" });
}

test.beforeAll(async () => {
  await db.rateLimit.deleteMany();
  const passwordHash = await hashPassword(password);
  for (const [name, role] of [["buyer", "CUSTOMER"], ["ops", "OPS"], ["finance", "FINANCE"], ["admin", "ADMIN"]] as const) {
    const account = await createManagedUser(db, { name: name === "buyer" ? accountName : `运营验收 ${role}`,
      email: email(name), passwordHash, role, status: "ACTIVE", isDemo: name === "buyer" });
    accounts[name] = account.id;
  }
  await createDemand(accounts.buyer, { requestId: randomUUID(), source: "ENTERPRISE", confirmed: true, description });
  await quoteSupply();
});
test.afterAll(() => db.$disconnect());

test("operations dashboard links to live lists, records an internal follow-up and collapses navigation on mobile", async ({ page }) => {
  test.setTimeout(220_000);
  await login(page, "ops");
  await page.goto("/admin?scope=DEMO");
  await expect(page.getByRole("heading", { name: "工作台" })).toBeVisible();
  await expect(page.getByRole("search", { name: "全站商品搜索" })).toHaveCount(0);
  await expect(page.getByRole("contentinfo")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "返回商城" })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "后台导航" });
  await expect(nav.getByRole("link", { name: "支付管理" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "账号管理" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "客户管理" })).toBeVisible();
  await nav.locator("summary").filter({ hasText: /^客户与销售$/ }).click();
  await expect(nav.getByRole("link", { name: "客户管理" })).not.toBeVisible();
  await nav.locator("summary").filter({ hasText: /^客户与销售$/ }).click();
  await shot(page, "01-ops-workbench-1440.png");
  const queue = page.getByRole("link", { name: /^待跟进需求/ });
  const count = await queue.locator("strong").innerText();
  expect(Number(count)).toBeGreaterThan(0);
  await queue.click();
  await expect(page.getByText(`共 ${count} 条需求`, { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: description }).first()).toBeVisible();

  await page.goto("/admin/customers?scope=DEMO");
  await page.getByRole("link", { name: accountName }).first().click();
  await expect(page.getByRole("heading", { name: "客户详情" })).toBeVisible();
  await expect(page.getByText(email("buyer"), { exact: true })).toHaveCount(0);
  await page.getByLabel("跟进备注").fill("演示内部备注，约定下一次方案确认。");
  await page.getByRole("combobox", { name: /客户用途/ }).selectOption("BUSINESS");
  await page.getByLabel("下次跟进（北京时间）").fill("2027-01-15T10:30");
  await page.getByRole("button", { name: "保存跟进" }).click();
  await expect(page.getByText("演示内部备注，约定下一次方案确认。", { exact: true })).toBeVisible();
  expect(await db.customerOperations.findUnique({ where: { customerId: accounts.buyer } })).toMatchObject({ ownerId: accounts.ops, purpose: "BUSINESS" });
  await shot(page, "02-customer-followup-1440.png");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin?scope=DEMO");
  await expect(page.getByRole("heading", { name: "工作台" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const trigger = page.getByRole("button", { name: "菜单", exact: true });
  await trigger.click();
  const drawer = page.getByRole("dialog", { name: "运营导航" });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("link", { name: "工作台" })).toHaveAttribute("aria-current", "page");
  await shot(page, "03-mobile-navigation-390.png");
  await page.keyboard.press("Escape");
  await expect(drawer).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await drawer.getByRole("link", { name: "供货提醒" }).click();
  await expect(page.getByRole("heading", { name: "供货提醒", exact: true })).toBeVisible();
  await expect(drawer).not.toBeVisible();
});

test("financial and administrator screens use authorized menus and deny direct customer access", async ({ page, browser }) => {
  test.setTimeout(220_000);
  await login(page, "finance");
  await page.goto("/admin?scope=DEMO");
  await expect(page.getByRole("heading", { name: "工作台" })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "后台导航" });
  await expect(nav.getByRole("link", { name: "支付管理" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "客户管理" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "交付管理" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^待审批退款/ })).toBeVisible();
  await shot(page, "04-finance-workbench-1440.png");
  await page.goto(`/admin/customers/${accounts.buyer}`);
  await expect(page).toHaveURL(/\/admin$/);
  const response = await page.request.post(`/api/admin/customers/${accounts.buyer}/followup`, {
    headers: { Origin: origin }, data: { requestId: randomUUID(), note: "未授权的记录", purpose: null, nextFollowupAt: null },
  });
  expect(response.status()).toBe(403);

  const admin = await browser.newPage();
  try {
    await login(admin, "admin");
    await admin.goto("/admin?scope=DEMO");
    const adminNav = admin.getByRole("navigation", { name: "后台导航" });
    await expect(adminNav.getByRole("link", { name: "账号管理" })).toBeVisible();
    await expect(adminNav.getByRole("link", { name: "客户管理" })).toBeVisible();
    await shot(admin, "05-admin-workbench-1440.png");
  } finally { await admin.close(); }

  const buyer = await browser.newPage();
  try {
    await login(buyer, "buyer");
    await buyer.goto("/admin");
    await expect(buyer).toHaveURL(/\/account$/);
    await expect(buyer.getByRole("navigation", { name: "后台导航" })).toHaveCount(0);
    await buyer.goto("/account/demands");
    await expect(buyer.getByRole("heading", { name: "我的需求" })).toBeVisible();
    expect(await buyer.content()).not.toContain("演示内部备注");
  } finally { await buyer.close(); }
});
