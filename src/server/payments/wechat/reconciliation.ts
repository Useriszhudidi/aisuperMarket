import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { HttpError } from "@/lib/http";
import { businessDate } from "@/lib/reporting/period";
import { audit } from "@/server/fulfillment/transaction";
import { canManageFunds, canViewPayments } from "@/server/payments/config";
import { billKinds, parseWeChatBill, type BillEntry, type BillKind } from "./bill-format";
import { weChatConfig } from "./config";
import { runWeChatJob, weChatJobKey } from "./jobs";
import { WeChatPayProvider } from "./provider";

const hour = 3_600_000;
const maxLocalRows = 50_000;
const day = 24 * hour;
const configProvider = weChatConfig ? new WeChatPayProvider(weChatConfig) : null;
const signedCents = (value: bigint | undefined | null) => value == null ? null : value < BigInt(0) ? -value : value;

export const billDifferenceLabels = {
  CHANNEL_ONLY: "渠道有记录，本地缺失", LOCAL_ONLY: "本地有记录，渠道缺失", AMOUNT: "金额或币种不符",
  REFUND_STATE: "退款状态不一致", DUPLICATE: "渠道重复流水", FEE: "手续费差异或待登记",
  SETTLEMENT: "结算证据缺失或不一致", IDENTITY: "原支付或商户单号不一致",
} as const;
type Code = keyof typeof billDifferenceLabels;

export function billPeriod(date: string, now = new Date()) {
  if (!z.iso.date().safeParse(date).success) throw new HttpError(400, "请选择有效账单日期。");
  const from = new Date(date + "T00:00:00+08:00");
  const to = new Date(+from + day);
  if (+now < +to + 10 * hour || +now - +from > 93 * day) throw new HttpError(409, "账单尚未到生成时间或已超出下载范围。");
  return { from, to };
}
const utc = (date: Date) => Prisma.sql`(${date}::timestamptz AT TIME ZONE 'UTC')`;

type Fact = { ref: string; link: string | null; merchantNumber: string | null; kind: string; amount: number; currency: string;
  occurred: Date; state: string; fee: bigint | null; settled: number | null };
async function localFacts(tx: Prisma.TransactionClient, provider: WeChatPayProvider, date: ReturnType<typeof billPeriod>, byBill: BillEntry[]) {
  const knownRefs = [...new Set(byBill.flatMap((row) => [row.channelRef, row.originalRef].filter((x): x is string => Boolean(x))))];
  const refs = knownRefs.length ? Prisma.sql`IN (SELECT jsonb_array_elements_text(${JSON.stringify(knownRefs)}::jsonb))` : Prisma.sql`IN (NULL)`;
  const merchant = provider.config.merchantId;
  const rows = await tx.$queryRaw<Fact[]>`
    SELECT * FROM (
      SELECT r."externalRef" AS ref, NULL::text AS link, w."outTradeNo" AS "merchantNumber", 'SALE'::text AS kind, r."amountCents" AS amount,
        r."currencyCode" AS currency, r."receivedAt" AS occurred, 'SUCCESS'::text AS state,
        (SELECT sum(f."amountCents") FROM "PaymentFeeEntry" f WHERE f."receiptId" = r.id AND f.kind = 'CHARGED') AS fee,
        CASE WHEN e."channelAmounts"->>'payer_total' = e."channelAmounts"->>'total' THEN r."amountCents" ELSE NULL END AS settled
      FROM "PaymentReceipt" r JOIN "PaymentEvent" e ON e.id = r."firstEventId"
      LEFT JOIN "WeChatPaymentIntent" w ON w."orderId" = e."orderId"
      WHERE r.provider = ${provider.name} AND r."merchantRef" = ${merchant}
        AND (r."externalRef" ${refs} OR r."receivedAt" >= ${utc(date.from)} AND r."receivedAt" < ${utc(date.to)})
      UNION ALL
      SELECT t."externalRef", t."originalExternalRef", a."requestKey"::text, 'REFUND', t."amountCents", t."currencyCode",
        t."occurredAt", 'SUCCESS', evidence.fee::bigint, evidence.settled::int
      FROM "RefundTransfer" t JOIN "RefundEvent" e ON e.id = t."eventId" LEFT JOIN "RefundAttempt" a ON a.id = e."attemptId"
      LEFT JOIN LATERAL (
        SELECT CASE WHEN count(DISTINCT x."channelAmounts"->>'refund_fee') = 1 THEN min(x."channelAmounts"->>'refund_fee') END AS fee,
          CASE WHEN count(DISTINCT x."channelAmounts"->>'settlement_refund') = 1 THEN min(x."channelAmounts"->>'settlement_refund') END AS settled
        FROM "RefundEvent" x WHERE x."refundId"=t."refundId" AND x."channelExternalRef"=t."externalRef" AND x.outcome='SUCCEEDED' AND x.issue IS NULL
      ) evidence ON true
      WHERE t.provider = ${provider.name} AND t."merchantRef" = ${merchant}
        AND (t."externalRef" ${refs} OR t."occurredAt" >= ${utc(date.from)} AND t."occurredAt" < ${utc(date.to)})
    ) rows LIMIT ${maxLocalRows + 1}
  `;
  if (rows.length > maxLocalRows) throw new HttpError(503, "本地对账批次超过当前处理上限。");
  return rows;
}

export async function importWeChatBill(date: string, kind: BillKind, provider = configProvider, now = new Date()) {
  if (!provider) throw new HttpError(503, "微信账单配置不完整。");
  const period = billPeriod(date, now);
  const { digest, raw } = await provider.downloadBill(date, kind);
  const rows = parseWeChatBill(raw, kind, provider.config.merchantId);
  const scope = { merchantRef: provider.config.merchantId, isolated: Boolean(provider.config.isolated), billDate: date, kind };
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(scope)}, 0))) lease`;
    const same = await tx.weChatBill.findUnique({ where: { merchantRef_isolated_billDate_kind_digest: { ...scope, digest } } });
    let bill = same;
    if (!bill) {
      await tx.weChatBill.updateMany({ where: { ...scope, current: true }, data: { current: false } });
      bill = await tx.weChatBill.create({ data: { ...scope, digest, rowCount: rows.length } });
      for (let i = 0; i < rows.length; i += 1000) await tx.weChatBillRow.createMany({ data: rows.slice(i, i + 1000).map((row) => ({ ...row, billId: bill!.id })) });
    }
    const local = await localFacts(tx, provider, period, rows);
    const map = new Map(local.map((row) => [`${row.kind}:${row.ref}`, row]));
    const requestKeys = [...new Set(rows.filter((row) => row.kind === "REFUND" && row.state !== "SUCCESS")
      .flatMap((row) => row.merchantRef && z.uuid().safeParse(row.merchantRef).success ? [row.merchantRef] : []))];
    const attempts = new Map<string, { provider: string; merchantRef: string; status: string }>();
    for (let i = 0; i < requestKeys.length; i += 1000) {
      const found = await tx.refundAttempt.findMany({ where: { requestKey: { in: requestKeys.slice(i, i + 1000) } },
        select: { requestKey: true, provider: true, merchantRef: true, status: true } });
      for (const attempt of found) attempts.set(attempt.requestKey, attempt);
    }
    const transfers = new Map(local.filter((row) => row.kind === "REFUND" && row.merchantNumber).map((row) => [row.merchantNumber, row]));
    const seen = new Set<string>();
    const issues = new Map<string, { key: string; channelRef: string; code: Code }>();
    const issue = (code: Code, ref: string, path: string) => {
      const key = `${code}:${path}`;
      issues.set(key, { key, channelRef: ref, code });
    };
    for (const row of rows) {
      const path = `${row.kind}:${row.channelRef}`;
      if (seen.has(path)) issue("DUPLICATE", row.channelRef, path);
      seen.add(path);
      if (kind === "TRADE") {
        const fact = map.get(path);
        if (!fact) {
          if (row.kind === "REFUND" && row.state !== "SUCCESS") {
            const key = row.merchantRef ?? "";
            const attempt = attempts.get(key);
            if (!attempt && !transfers.has(key)) issue("CHANNEL_ONLY", row.channelRef, path);
            else if (transfers.has(key) || attempt?.provider !== provider.name ||
              attempt.merchantRef !== scope.merchantRef || attempt.status === "SUCCEEDED") issue("REFUND_STATE", row.channelRef, path);
          } else issue("CHANNEL_ONLY", row.channelRef, path);
          continue;
        }
        if (row.currencyCode !== fact.currency || (row.totalCents != null && row.totalCents !== BigInt(fact.amount))) issue("AMOUNT", row.channelRef, path);
        if (row.state !== fact.state) issue("REFUND_STATE", row.channelRef, path);
        if ((row.kind === "REFUND" && row.originalRef !== fact.link) || (row.merchantRef && row.merchantRef !== fact.merchantNumber)) issue("IDENTITY", row.channelRef, path);
        if (row.settlementCents == null || fact.settled === null || row.settlementCents !== BigInt(fact.settled)) issue("SETTLEMENT", row.channelRef, path);
        if (row.feeCents != null && signedCents(row.feeCents) !== fact.fee && (fact.fee !== null || row.feeCents !== BigInt(0))) issue("FEE", row.channelRef, path);
      } else if (row.originalRef && row.kind !== "OTHER") {
        const isRefund = row.kind === "REFUND_SETTLED" || row.kind === "FEE_RECOVERY";
        const fact = map.get(`${isRefund ? "REFUND" : "SALE"}:${row.originalRef}`);
        if (!fact) issue("CHANNEL_ONLY", row.channelRef, path);
        else if (row.kind === "FEE" || row.kind === "FEE_RECOVERY") {
          if (fact.fee === null || fact.fee !== signedCents(row.totalCents)) issue("FEE", row.channelRef, path);
        } else if (fact.settled === null || BigInt(fact.settled) !== signedCents(row.totalCents)) issue("SETTLEMENT", row.channelRef, path);
      }
    }
    if (kind === "TRADE") {
      for (const fact of local) {
        const path = `${fact.kind}:${fact.ref}`;
        if (fact.occurred >= period.from && fact.occurred < period.to && !seen.has(path)) issue("LOCAL_ONLY", fact.ref, path);
      }
    }
    const issueRows = [...issues.values()];
    const existing = await tx.weChatBillDifference.findMany({ where: { billId: bill.id }, select: { id: true, key: true } });
    const oldKeys = new Set(existing.map(({ key }) => key));
    await tx.weChatBillDifference.updateMany({ where: { billId: bill.id, open: true }, data: { open: false } });
    for (let i = 0; i < issueRows.length; i += 1000) {
      const chunk = issueRows.slice(i, i + 1000);
      await tx.weChatBillDifference.createMany({ data: chunk.filter(({ key }) => !oldKeys.has(key)).map((row) => ({ ...row, billId: bill!.id })) });
      await tx.weChatBillDifference.updateMany({ where: { billId: bill.id, key: { in: chunk.map(({ key }) => key) } },
        data: { open: true, lastSeenAt: now } });
    }
    return { id: bill.id, repeated: Boolean(same), pending: issues.size };
  }, { timeout: 40_000 });
}

export const billReviewInput = z.strictObject({ note: z.string().trim().min(2).max(500) });
export async function reviewBillDifference(actorId: string, id: string, raw: z.infer<typeof billReviewInput>) {
  const { note } = billReviewInput.parse(raw);
  return db.$transaction(async (tx) => {
    const actor = await tx.user.findUnique({ where: { id: actorId, status: "ACTIVE" }, select: { role: true } });
    if (!actor || !canManageFunds(actor.role, actorId)) throw new HttpError(403, "无权记录渠道核查。");
    const difference = await tx.weChatBillDifference.findFirst({ where: { id, bill: { current: true,
      ...(env.NODE_ENV === "production" ? { isolated: false } : {}) } }, select: { id: true } });
    if (!difference) throw new HttpError(404, "差异不存在或所属版本已归档。");
    const review = await tx.weChatBillReview.create({ data: { differenceId: id, actorId, note } });
    await audit(tx, actorId, "wechat-bill-difference", id, "REVIEW", { reviewId: review.id });
    return { id: review.id };
  });
}

export async function billDashboard(role: Parameters<typeof canViewPayments>[0], input: { date?: unknown; kind?: unknown; code?: unknown; page?: unknown; scope?: unknown }) {
  if (!canViewPayments(role)) throw new HttpError(403, "无权查看渠道账单。");
  const isolated = env.NODE_ENV !== "production" && input.scope === "DEMO";
  const date = typeof input.date === "string" && z.iso.date().safeParse(input.date).success ? input.date : businessDate(new Date(Date.now() - day));
  const kind = billKinds.find((k) => k === input.kind) ?? "TRADE";
  const filter = typeof input.code === "string" && Object.hasOwn(billDifferenceLabels, input.code) ? input.code : "";
  const maxPage = typeof input.page === "string" ? Math.min(2_500, Math.max(1, Number.parseInt(input.page, 10) || 1)) : 1;
  const bills = await db.weChatBill.findMany({ where: { isolated, billDate: date, kind },
    orderBy: [{ current: "desc" }, { createdAt: "desc" }], take: 10,
    select: { id: true, merchantRef: true, current: true, rowCount: true, digest: true, createdAt: true } });
  const where = { billId: { in: bills.filter((bill) => bill.current).map((bill) => bill.id) }, open: true,
    ...(filter ? { code: filter } : {}) };
  const total = await db.weChatBillDifference.count({ where });
  const pages = Math.min(2_500, Math.max(1, Math.ceil(total / 20)));
  const page = Math.min(maxPage, pages);
  const differences = await db.weChatBillDifference.findMany({ where, take: 20, skip: (page - 1) * 20,
    orderBy: [{ code: "asc" }, { id: "asc" }],
    include: { reviews: { take: 3, orderBy: { createdAt: "desc" }, select: { id: true, note: true, createdAt: true } } } });
  const jobs = await db.weChatJobRun.findMany({ where: { key: { startsWith: isolated ? "wechat_test:" : "wechat:" } },
    orderBy: { lastSuccess: "desc" }, take: 8, select: { key: true, lastFailure: true, lastSuccess: true, pending: true, failure: true } });
  return { bills, differences, jobs, date, kind, filter, page, pages, total, isolated };
}

export async function reconcileWeChatCommand(date: string, kind: BillKind, provider = configProvider, review = false) {
  if (!provider) throw new HttpError(503, "微信账单配置不完整。");
  if (kind !== "TRADE" && !(process.env.WECHAT_PAY_FUND_BILL_ACCOUNTS ?? "").split(",").map((s) => s.trim()).includes(kind)) {
    throw new HttpError(403, "未启用此资金账单账户权限。");
  }
  return runWeChatJob(weChatJobKey(provider, `bill:${kind}:${date}`), async () => (await importWeChatBill(date, kind, provider)).pending, { review, limit: 6 });
}
