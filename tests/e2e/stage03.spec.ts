import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { createManagedUser, bootstrapAdmin } from "../../src/lib/auth/accounts";
import { db } from "../../src/lib/db";

test.describe.configure({ mode: "serial" });

const origin = "http://127.0.0.1:3213";
const token = randomBytes(4).toString("hex");
const password = randomBytes(18).toString("hex");
const mailbox = (role: string) => `e2e-${token}-${role.toLowerCase()}@example.test`;
const post = (api: APIRequestContext, path: string, data: unknown, source = origin) =>
  api.post(path, { data, headers: { Origin: source } });

async function signIn(api: APIRequestContext, role: string) {
  const response = await post(api, "/api/auth/sign-in/email", { email: mailbox(role), password });
  expect(response.status(), await response.text()).toBe(200);
}

async function shot(page: Page, name: string) {
  const folder = process.env.STAGE03_SHOTS;
  if (!folder) return;
  await mkdir(folder, { recursive: true });
  await page.screenshot({ path: join(folder, name), fullPage: true, caret: "initial", animations: "disabled" });
}

test.beforeAll(async () => {
  await bootstrapAdmin({ name: "验收管理员", email: mailbox("ADMIN"), password });
  const passwordHash = await hashPassword(password);
  for (const role of ["OPS", "FINANCE", "CUSTOMER"] as const) {
    await createManagedUser(db, { name: role === "CUSTOMER" ? "另一位客户" : role,
      email: mailbox(role), passwordHash, role, status: "ACTIVE" });
  }
});

test.afterAll(async () => { await db.$disconnect(); });

test("staff can manage a real catalog and public output removes private supply data", async ({ browser, page }) => {
  const ops = await browser.newContext();
  try {
    await signIn(ops.request, "OPS");
    await signIn(page.request, "ADMIN");
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "工作台" })).toBeVisible();
    await shot(page, "admin-dashboard-1440.png");
    await page.goto("/admin/users");
    await expect(page.getByRole("heading", { name: "账号管理" })).toBeVisible();
    await shot(page, "admin-users-1440.png");

    const employee = await db.user.findUniqueOrThrow({ where: { email: mailbox("CUSTOMER") } });
    const revision = employee.updatedAt.toISOString();
    const roleChange = await post(page.request, "/api/admin/users", { id: employee.id, revision,
      name: employee.name, email: employee.email, role: "FINANCE", status: "ACTIVE" });
    expect(roleChange.status()).toBe(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: employee.id } })).role).toBe("FINANCE");

    const operator = await ops.newPage();
    await operator.goto("/admin/categories/edit");
    await operator.getByLabel("名称", { exact: true }).fill("验收办公");
    await operator.getByLabel("公开标识").fill(`e2e-${token}-office`);
    await operator.getByLabel("状态").selectOption("ACTIVE");
    await operator.getByRole("button", { name: "保存", exact: true }).click();
    await expect(operator).toHaveURL(/\/admin\/categories$/);
    await expect(operator.getByRole("rowheader", { name: /验收办公/ })).toBeVisible();
    const category = await db.category.findUniqueOrThrow({ where: { slug: `e2e-${token}-office` } });

    await operator.goto("/admin/products/edit");
    await operator.getByLabel("名称", { exact: true }).fill("后台联动验收商品");
    await operator.getByLabel("公开标识").fill(`e2e-${token}-product`);
    await operator.getByRole("combobox", { name: "分类", exact: true }).selectOption(category.id);
    await operator.getByLabel("列表摘要").fill("验证真实数据库商品检索");
    await operator.getByLabel("详细介绍").fill("公开描述，按规格选择交付内容。");
    await operator.getByLabel("适用人群").fill("独立办公团队");
    await operator.getByRole("checkbox", { name: "办公提效" }).check();
    await operator.getByLabel("独立封面地址").fill("/market/documents.webp");
    await operator.getByLabel("详情图片地址").fill("/market/nodes.webp");
    await shot(operator, "admin-product-edit-1440.png");
    await operator.getByRole("button", { name: "保存", exact: true }).click();
    await expect(operator).toHaveURL(/\/admin\/products$/);
    await expect(operator.getByRole("rowheader", { name: /后台联动验收商品/ })).toBeVisible();
    const product = await db.product.findUniqueOrThrow({ where: { slug: `e2e-${token}-product` } });

    const skuData = {
      productId: product.id, code: "base", name: "办公套件", description: "固定价规格", audience: "办公团队",
      scenes: "office", status: "ACTIVE", priceMode: "FIXED", priceCents: 50000, billingKind: "ONE_TIME", billingLabel: "套",
      deliveryKind: "DIGITAL", delivery: "交付资料", timing: "两个工作日", limits: "单团队内部使用", refundPolicyVersion: "2026-01",
      support: "适用书面商品条款", authorization: "VERIFIED", authorizationRef: "E2E-EVIDENCE-PRIVATE",
      minMarginBps: 1000,
    };
    const skuResult = await post(ops.request, "/api/admin/skus", skuData);
    expect(skuResult.status(), await skuResult.text()).toBe(200);
    const skuId = (await skuResult.json()).id as string;
    const vendor = await post(ops.request, "/api/admin/suppliers", {
      code: `e2e-${token}-supply`, name: "验收供应商", status: "ACTIVE", contactRef: "E2E-CONTACT-PRIVATE",
    });
    expect(vendor.status()).toBe(200);
    const supplierId = (await vendor.json()).id as string;
    const offerData = {
      skuId, supplierId, label: "验证供货", costCents: 24567, authorization: "VERIFIED", authorizationRef: "E2E-OFFER-EVIDENCE",
      status: "CONFIRMED", leadTime: "一周", validFrom: new Date(Date.now() - 30_000).toISOString(),
      validUntil: new Date(Date.now() + 10 * 60_000).toISOString(),
    };
    const offer = await post(ops.request, "/api/admin/offers", offerData);
    expect(offer.status(), await offer.text()).toBe(200);
    await operator.goto("/admin/suppliers");
    await expect(operator.getByRole("rowheader", { name: /验收供应商/ })).toBeVisible();
    await shot(operator, "admin-suppliers-1440.png");

    const sku = await db.sku.findUniqueOrThrow({ where: { id: skuId } });
    const activate = await post(ops.request, "/api/admin/skus", { ...skuData, id: skuId,
      revision: sku.updatedAt.toISOString(), saleEnabled: true });
    expect(activate.status(), await activate.text()).toBe(200);

    await operator.goto(`/admin/products/edit?id=${product.id}`);
    await operator.getByLabel("名称", { exact: true }).fill("后台更新的验收商品");
    await operator.getByLabel("状态").selectOption("ACTIVE");
    await operator.getByRole("button", { name: "保存", exact: true }).click();
    await expect(operator.getByRole("rowheader", { name: /后台更新的验收商品/ })).toBeVisible();
    await shot(operator, "admin-products-1440.png");
    await operator.getByRole("combobox", { name: "状态筛选" }).selectOption("ACTIVE");
    const search = operator.getByRole("search", { name: "搜索管理记录" });
    await search.getByRole("searchbox").fill("后台更新");
    await search.getByRole("button", { name: "搜索" }).click();
    await expect(operator.getByRole("rowheader", { name: /后台更新的验收商品/ })).toBeVisible();

    await page.goto("/market?q=" + encodeURIComponent("验收商品"));
    await expect(page.getByRole("heading", { name: "后台更新的验收商品" })).toBeVisible();
    await page.getByRole("link", { name: /查看详情.*验收商品/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "后台更新的验收商品" })).toBeVisible();
    await expect(page.getByRole("button", { name: "预览购买规格" })).toBeVisible();
    await expect(page.getByRole("img", { name: /详情图/ })).toBeVisible();
    const detail = await page.request.get(`/product/${product.slug}`);
    expect(await detail.text()).not.toMatch(/24567|E2E-(?:CONTACT|OFFER|EVIDENCE)|costCents|authorizationRef/);
    await page.goto("/request");
    await page.getByRole("textbox", { name: /希望完成什么/ }).fill("后台更新的验收商品");
    await page.getByRole("button", { name: "匹配商品" }).click();
    await expect(page.getByRole("heading", { name: "后台更新的验收商品" })).toBeVisible();

    const storedOffer = await db.supplierOffer.findUniqueOrThrow({ where: { id: (await offer.json()).id } });
    const expire = await post(ops.request, "/api/admin/offers", { ...offerData, id: storedOffer.id,
      revision: storedOffer.updatedAt.toISOString(), validUntil: new Date(Date.now() - 1_000).toISOString() });
    expect(expire.status()).toBe(200);
    await page.goto(`/product/${product.slug}`);
    await expect(page.getByRole("link", { name: "查看询价入口" })).toBeVisible();
    await expect(page.getByRole("button", { name: "预览购买规格" })).toHaveCount(0);

    await operator.goto(`/admin/products/edit?id=${product.id}`);
    await operator.getByLabel("状态").selectOption("PAUSED");
    await operator.getByRole("button", { name: "保存", exact: true }).click();
    await expect(operator).toHaveURL(/\/admin\/products$/);
    await page.goto(`/product/${product.slug}`);
    await expect(page.getByRole("heading", { name: "找不到此页面" })).toBeVisible();
  } finally {
    await ops.close();
  }
});

test("registration, ownership, logout and denied writes use server-side authentication", async ({ page, browser }) => {
  const deny = { slug: `e2e-deny-${token}`, name: "禁止新增", status: "ACTIVE", artwork: "documents", sortOrder: 0 };
  expect((await post(page.request, "/api/admin/categories", deny)).status()).toBe(401);
  expect((await post(page.request, "/api/admin/categories", deny, "https://invalid.example")).status()).toBe(403);

  await page.goto("/register");
  await page.getByLabel("姓名或昵称").fill("验收客户");
  await page.getByLabel("邮箱").fill(mailbox("REGISTERED"));
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "创建账号" }).click();
  await expect(page.getByRole("status")).toContainText("账号已创建");
  const registered = await db.user.findUniqueOrThrow({ where: { email: mailbox("REGISTERED") } });
  expect(registered.role).toBe("CUSTOMER");

  const maliciousRole = await post(page.request, "/api/auth/sign-up/email", {
    name: "角色边界测试", email: mailbox("FORGED"), password, role: "ADMIN", emailVerified: true,
  });
  expect(maliciousRole.status()).toBe(200);
  expect(await db.user.findUnique({ where: { email: mailbox("FORGED") } })).toMatchObject({ role: "CUSTOMER", emailVerified: false });

  await page.getByRole("link", { name: "前往登录" }).click();
  await page.getByLabel("邮箱").fill(mailbox("REGISTERED"));
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人中心", exact: true })).toBeVisible();
  expect((await post(page.request, "/api/admin/categories", deny)).status()).toBe(403);
  const other = await db.user.findUniqueOrThrow({ where: { email: mailbox("CUSTOMER") } });
  const profile = await page.request.get(`/api/account?id=${other.id}`);
  expect((await profile.json()).account.id).toBe(registered.id);

  const finance = await browser.newContext();
  try {
    await signIn(finance.request, "FINANCE");
    expect((await post(finance.request, "/api/admin/categories", deny)).status()).toBe(403);
    expect((await post(finance.request, "/api/admin/users", {})).status()).toBe(403);
    expect(await db.category.findUnique({ where: { slug: deny.slug } })).toBeNull();
  } finally {
    await finance.close();
  }

  await page.getByRole("button", { name: "退出登录" }).click();
  await expect(page.getByRole("heading", { name: "登录", exact: true })).toBeVisible();
  expect((await page.request.get("/api/account")).status()).toBe(401);
});

test("mobile filters expose close and apply controls throughout scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/market");
  await page.getByRole("button", { name: "筛选", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "筛选商品" });
  await expect(drawer.getByRole("button", { name: "关闭" })).toBeInViewport();
  await expect(drawer.getByRole("button", { name: "应用筛选" })).toBeInViewport();
  await drawer.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(drawer.getByRole("button", { name: "关闭" })).toBeInViewport();
  await expect(drawer.getByRole("button", { name: "应用筛选" })).toBeInViewport();
  await shot(page, "mobile-filters-390.png");
  await drawer.getByRole("button", { name: "关闭" }).click();
  await expect(drawer).not.toBeVisible();
});

test("database rate limiter rejects further login attempts and ignores untrusted IP headers", async ({ request }) => {
  // This worker uses a dedicated database, so isolate the limiter from earlier successful UI sessions.
  await db.rateLimit.deleteMany();
  const statuses: number[] = [];
  for (let index = 0; index < 10; index++) {
    const response = await request.post("/api/auth/sign-in/email", {
      headers: { Origin: origin, "x-market-rate-ip": `10.0.0.${index + 1}` },
      data: { email: mailbox("UNKNOWN"), password },
    });
    statuses.push(response.status());
    if (response.status() === 429) expect(response.headers()["retry-after"]).toBeTruthy();
  }
  expect(statuses.slice(0, 8).every((status) => status === 401)).toBe(true);
  expect(statuses.slice(8)).toEqual([429, 429]);
  expect(await db.rateLimit.count()).toBeGreaterThan(0);
});
