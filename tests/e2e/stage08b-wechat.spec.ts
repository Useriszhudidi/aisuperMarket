import { randomBytes, randomInt } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { createManagedUser } from "../../src/lib/auth/accounts";
import { db } from "../../src/lib/db";
import { businessDate } from "../../src/lib/reporting/period";
import { requestRefundReview } from "../../src/server/aftercare/support";
import { parseWeChatConfig } from "../../src/server/payments/wechat/config";
import { WeChatPayProvider } from "../../src/server/payments/wechat/provider";
import { importWeChatBill } from "../../src/server/payments/wechat/reconciliation";
import { weChatFixtureEnv, weChatGateway } from "../fixtures/wechat-gateway";
import { paymentFixture } from "../integration/payment-fixture";

const password = randomBytes(20).toString("hex");
const stamp = randomBytes(8).toString("hex");
const email = (name: string) => `wechat-funds-${stamp}-${name}@example.test`;
async function login(page: Page, name: string) {
  await page.goto("/login");
  await page.getByLabel("邮箱").fill(email(name));
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: name === "finance" ? /经营总览|运营工作台|个人中心/ : "个人中心" })).toBeVisible({ timeout: 15_000 });
}
async function screenshot(page: Page, name: string) {
  const folder = process.env.STAGE08B_SHOTS;
  if (!folder) return;
  await mkdir(folder, { recursive: true });
  await page.screenshot({ path: join(folder, name), fullPage: true, animations: "disabled" });
}
test.afterAll(async () => { await db.$disconnect(); });

test("isolated Native finance approves and verifies a refund and reviews a verified bill", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const passwordHash = await hashPassword(password);
  const buyer = await createManagedUser(db, { name: "隔离验收客户", email: email("buyer"), passwordHash, role: "CUSTOMER", status: "ACTIVE" });
  await createManagedUser(db, { name: "隔离验收财务", email: email("finance"), passwordHash, role: "FINANCE", status: "ACTIVE" });
  const { product } = await paymentFixture();
  await login(page, "buyer");
  await page.goto(`/product/${product.slug}`);
  await page.getByRole("link", { name: "前往结账" }).click();
  await page.getByRole("checkbox", { name: /已核对总价/ }).check();
  await page.getByRole("button", { name: "提交订单" }).click();
  await expect(page.getByRole("heading", { name: "订单详情" })).toBeVisible({ timeout: 15_000 });
  const orderId = new URL(page.url()).pathname.split("/").at(-1)!;
  await page.getByRole("link", { name: "前往微信支付" }).click();
  await expect(page.getByText("隔离验收 · 无真实资金交易。", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "获取微信支付二维码" }).click();
  const verify = page.getByRole("button", { name: "我已付款，查询结果" });
  await expect(verify).toBeVisible({ timeout: 15_000 });
  await expect(async () => {
    if (await verify.isVisible()) await verify.click();
    await expect(page.getByText("已付款待采购", { exact: true })).toBeVisible({ timeout: 1_800 });
  }).toPass({ timeout: 18_000 });
  const [procurement] = await Promise.all([
    db.procurement.findUniqueOrThrow({ where: { orderId } }),
    requestRefundReview(buyer.id, orderId, { reason: "QUALITY" }),
  ]);
  const refund = await db.refund.findFirstOrThrow({ where: { orderId } });

  const finance = await browser.newPage();
  try {
    await login(finance, "finance");
    await finance.goto(`/admin/procurement/${procurement.id}`);
    await expect(finance.getByRole("heading", { name: "采购资金控制" })).toBeVisible();
    await expect(finance.getByText("隔离资金仅供验收，正式采购额度为零。")).toBeVisible();
    await screenshot(finance, "procurement-funding.png");
    await finance.goto(`/admin/refunds/${refund.id}`);
    await finance.getByLabel("审批依据（内部）").fill("隔离验收，已核实采购未启动");
    await finance.getByRole("button", { name: "批准整单退款" }).click();
    await finance.getByRole("button", { name: "提交已批准的微信退款" }).click();
    await expect(finance.getByRole("heading", { name: "微信原退款核验" })).toBeVisible({ timeout: 10_000 });
    expect(await db.refundTransfer.count({ where: { refundId: refund.id } })).toBe(0);
    const query = finance.getByRole("button", { name: "查询原微信退款" });
    await expect(async () => {
      await query.click();
      expect((await db.refund.findUnique({ where: { id: refund.id } }))?.status).toBe("SUCCEEDED");
    }).toPass({ timeout: 20_000, intervals: [1000, 1500, 2500] });
    await expect(finance.getByText("已核验实退", { exact: true })).toBeVisible();
    await expect(query).toBeEnabled();
    const paymentIntent = await db.weChatPaymentIntent.findUniqueOrThrow({ where: { orderId }, include: { payment: true } });
    const refundIntent = await db.refundAttempt.findFirstOrThrow({ where: { refundId: refund.id } });
    const transfer = await db.refundTransfer.findFirstOrThrow({ where: { refundId: refund.id, credited: true } });
    const callbackGateway = weChatGateway(JSON.parse(process.env.WECHAT_E2E_FIXTURE!) as ReturnType<typeof weChatFixtureEnv>);
    const amount = { total: transfer.amountCents, refund: transfer.amountCents, currency: "CNY" };
    callbackGateway.refunds.set(refundIntent.requestKey, { state: "SUCCESS", occurred: transfer.occurredAt.toISOString(), id: transfer.externalRef,
      request: { out_refund_no: refundIntent.requestKey, transaction_id: transfer.originalExternalRef, amount },
      trade: { state: "SUCCESS", transactionId: transfer.originalExternalRef,
        trade: { out_trade_no: paymentIntent.outTradeNo, description: "隔离验收", time_expire: paymentIntent.channelExpiresAt.toISOString(), amount } } });
    const proof = callbackGateway.refundNotification(refundIntent.requestKey);
    for (const response of await Promise.all([1, 2].map(() => finance.request.post("/api/payments/wechat/refund-notification", {
      headers: Object.fromEntries(proof.headers), data: proof.raw,
    })))) expect(response.status()).toBe(204);
    expect(await db.refundTransfer.count({ where: { refundId: refund.id, credited: true } })).toBe(1);
    await screenshot(finance, "refund-verified.png");

    const keys = { ...weChatFixtureEnv(), WECHAT_PAY_MCHID: String(randomInt(1_900_000_000, 2_000_000_000)) };
    const channelRef = String(randomInt(1_000_000, 9_999_999));
    const transport = weChatGateway(keys);
    const provider = new WeChatPayProvider(parseWeChatConfig({ ...process.env, ...keys })!, transport.transport);
    const billDate = businessDate(new Date(Date.now() - 2 * 86_400_000));
    transport.bills.set(billDate + ":TRADE", [
      "交易时间,商户号,微信订单号,商户订单号,交易状态,货币种类,订单金额,应结订单金额,手续费",
      `${billDate} 15:00:00,${keys.WECHAT_PAY_MCHID},${channelRef},QA-NATIVE-ONLY,SUCCESS,CNY,120.00,120.00,0.10`,
      "总交易单数,订单总金额,应结订单总金额,手续费总金额",
      "1,120.00,120.00,0.10",
    ].join("\n"));
    await importWeChatBill(billDate, "TRADE", provider);
    await finance.goto(`/admin/finance/reconciliation?view=wechat&scope=DEMO&date=${billDate}`);
    const entry = finance.getByRole("row").filter({ hasText: channelRef });
    await expect(entry.getByText("渠道有记录，本地缺失", { exact: true })).toBeVisible();
    await entry.getByText("登记核查", { exact: true }).click();
    await entry.getByLabel("核查依据与结果").fill("隔离验收，已登记原渠道差异");
    await entry.getByRole("button", { name: "保存核查记录" }).click();
    await expect(entry.getByText(/隔离验收，已登记原渠道差异/)).toBeVisible();
    await expect(entry.getByRole("button", { name: "保存核查记录" })).toBeHidden();
    await screenshot(finance, "wechat-bill-reconciliation.png");
  } finally { await finance.close(); }
});
