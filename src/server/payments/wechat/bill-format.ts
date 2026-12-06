import { HttpError } from "@/lib/http";

export const billKinds = ["TRADE", "BASIC", "OPERATION", "FEES"] as const;
export type BillKind = typeof billKinds[number];
export type BillEntry = {
  line: number; kind: string; channelRef: string; merchantRef?: string | null; originalRef?: string | null;
  occurredAt: Date; currencyCode?: string | null; totalCents?: bigint | null; settlementCents?: bigint | null;
  discountCents?: bigint | null; feeCents?: bigint | null; state?: string | null;
};
const invalid = () => new HttpError(502, "微信账单格式或汇总不一致。");

export function decimalCents(value: string | undefined): bigint | null {
  if (!value) return null;
  const checked = /^(-?)([0-9]{1,14})(?:\.([0-9]{1,2}))?$/.exec(value);
  if (!checked) throw invalid();
  const cents = BigInt(checked[2]) * BigInt(100) + BigInt((checked[3] ?? "").padEnd(2, "0"));
  return checked[1] ? -cents : cents;
}

function csv(raw: string) {
  const lines: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < raw.length; i++) {
    const char = raw[i];
    if (char === '"' && (quoted || field === "" || field === "`")) {
      if (quoted && raw[i + 1] === '"') { field += '"'; i++; } else quoted = !quoted;
    } else if (!quoted && (char === "," || char === "\n")) {
      row.push(field.replace(/^`/, "").trim());
      field = "";
      if (char === "\n") {
        if (row.some(Boolean)) lines.push(row);
        row = [];
      }
    } else field += char;
    if (field.length > 16_384 || row.length > 64 || lines.length > 50_002) throw invalid();
  }
  if (quoted) throw invalid();
  row.push(field.replace(/^`/, "").trim());
  if (row.some(Boolean)) lines.push(row);
  return lines;
}

const ref = (value: string | undefined, required = false) => {
  if (!value || value === "0") { if (required) throw invalid(); return null; }
  if (!/^[A-Za-z0-9_.*|/-]{1,128}$/.test(value)) throw invalid();
  return value;
};
const moment = (value: string | undefined) => {
  if (!value || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) throw invalid();
  const at = new Date(value.replace(" ", "T") + "+08:00");
  if (!Number.isFinite(+at) || new Date(+at + 28_800_000).toISOString().slice(0, 19).replace("T", " ") !== value) throw invalid();
  return at;
};

function trade(get: (name: string) => string | undefined, line: number, merchant: string): BillEntry {
  if (get("商户号") !== merchant) throw invalid();
  const state = get("交易状态");
  const sale = state === "SUCCESS";
  if (!sale && state !== "REFUND" && state !== "REVOKED") throw invalid();
  const originalRef = ref(get("微信订单号"), true)!;
  const refund = ref(get("微信退款单号"));
  const currencyCode = get("货币种类");
  if (!currencyCode || !/^[A-Z]{3}$/.test(currencyCode)) throw invalid();
  return {
    line, kind: sale ? "SALE" : refund ? "REFUND" : "REVOKED", originalRef, channelRef: refund ?? originalRef,
    merchantRef: ref(get(sale ? "商户订单号" : "商户退款单号")),
    occurredAt: moment((!sale && get("退款成功时间") !== "0" ? get("退款成功时间") : undefined) || get("交易时间")),
    currencyCode, state: sale ? state : get("退款状态") || state,
    totalCents: decimalCents(get(sale ? "订单金额" : "申请退款金额")),
    settlementCents: decimalCents(sale ? get("应结订单金额") ?? get("总金额") : get("退款金额")),
    discountCents: decimalCents(sale ? get("代金券金额") ?? get("企业红包金额") : get("充值券退款金额")),
    feeCents: decimalCents(get("手续费")),
  };
}

function fund(get: (name: string) => string | undefined, line: number): BillEntry {
  const change = decimalCents(get("收支金额(元)") ?? get("收支金额（元）"));
  const direction = get("收支类型");
  if (change === null || change < BigInt(0) || (direction !== "收入" && direction !== "支出")) throw invalid();
  const type = (get("业务类型") ?? "").slice(0, 50);
  const kind = type === "退还交易手续费" ? "FEE_RECOVERY" : type === "扣除交易手续费" ? "FEE" : type === "交易" ? "SETTLED" : type === "退款" ? "REFUND_SETTLED" : "OTHER";
  return {
    line, kind, channelRef: ref(get("资金流水单号"), true)!, originalRef: ref(get("微信支付业务单号")),
    merchantRef: ref(get("业务凭证号")), occurredAt: moment(get("记账时间")),
    totalCents: direction === "收入" ? change : -change, currencyCode: "CNY", state: direction,
  };
}

export function parseWeChatBill(raw: string, kind: BillKind, merchant: string) {
  const lines = csv(raw);
  const header = lines.shift();
  const summary = lines.pop();
  const totals = lines.pop();
  if (!header || !summary || !totals || new Set(header).size !== header.length || summary.length !== totals.length ||
      !/^\d{1,6}$/.test(summary[0]) || Number(summary[0]) !== lines.length ||
      !(kind === "TRADE" ? /^(总交易单数|总交易笔数)$/ : /^资金流水总笔数$/).test(totals[0])) throw invalid();
  if (kind === "TRADE" ? !["商户号", "微信订单号", "交易状态", "货币种类"].every((name) => header.includes(name))
    : !["记账时间", "资金流水单号", "收支类型"].every((name) => header.includes(name))) throw invalid();
  const rows = lines.map((columns, index) => {
    if (columns.length !== header.length) throw invalid();
    const fields = new Map(header.map((field, i) => [field, columns[i]]));
    const get = (name: string) => fields.get(name);
    return kind === "TRADE" ? trade(get, index + 1, merchant) : fund(get, index + 1);
  });
  const check = (name: string, sum: bigint, count = false) => {
    const i = totals.indexOf(name);
    if (i === -1) return;
    const value = summary[i];
    if (count ? !/^\d+$/.test(value) || BigInt(value) !== sum : decimalCents(value) !== sum) throw invalid();
  };
  const sum = (pick: (row: BillEntry) => bigint | null | undefined) => rows.reduce((total, row) => total + (pick(row) ?? BigInt(0)), BigInt(0));
  if (kind === "TRADE" && new Set(rows.map(({ currencyCode }) => currencyCode)).size <= 1) {
    check("订单总金额", sum((r) => r.kind === "SALE" ? r.totalCents : null));
    check("应结订单总金额", sum((r) => r.kind === "SALE" ? r.settlementCents : null));
    check("申请退款总金额", sum((r) => r.kind === "SALE" ? null : r.totalCents));
    check("退款总金额", sum((r) => r.kind === "SALE" ? null : r.settlementCents));
    check("手续费总金额", sum((r) => r.feeCents));
  } else if (kind !== "TRADE") {
    check("收入笔数", BigInt(rows.filter((r) => r.state === "收入").length), true);
    check("支出笔数", BigInt(rows.filter((r) => r.state === "支出").length), true);
    check("收入金额", sum((r) => r.state === "收入" ? r.totalCents : null));
    check("支出金额", -sum((r) => r.state === "支出" ? r.totalCents : null));
  }
  return rows;
}
