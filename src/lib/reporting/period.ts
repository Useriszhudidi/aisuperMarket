export const reportPeriods = {
  today: "今日", yesterday: "昨日", week: "最近 7 天", month30: "最近 30 天", month: "本月", custom: "自定义",
} as const;
export const reportBases = { cash: "期间资金收支", order: "下单日期批次", sale: "有效成交日期批次" } as const;
export type ReportPeriod = keyof typeof reportPeriods;
export type ReportBasis = keyof typeof reportBases;
export type ReportQuery = Record<string, string | string[] | undefined>;
export const reportZone = "Asia/Shanghai";
const day = 86_400_000;

export function businessDate(value: Date) {
  return new Date(+value + 8 * 3_600_000).toISOString().slice(0, 10);
}

function calendarDate(value: ReportQuery[string]) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const stamp = new Date(`${value}T00:00:00+08:00`);
  return Number.isFinite(+stamp) && businessDate(stamp) === value ? stamp : null;
}

export function reportWindow(query: ReportQuery, basisDefault: ReportBasis, now = new Date()) {
  const asOf = now;
  const current = businessDate(asOf);
  const today = calendarDate(current)!;
  const period = Object.keys(reportPeriods).find((key) => key === query.period) as ReportPeriod | undefined ?? "week";
  const basis = Object.keys(reportBases).find((key) => key === query.basis) as ReportBasis | undefined ?? basisDefault;
  const start = period === "today" ? today : period === "yesterday" ? new Date(+today - day)
    : period === "month" ? calendarDate(`${current.slice(0, 7)}-01`)!
    : period === "month30" ? new Date(+today - 29 * day) : period === "custom" ? calendarDate(query.from) : new Date(+today - 6 * day);
  const last = period === "yesterday" ? new Date(+today - day) : period === "custom" ? calendarDate(query.to) : today;
  if (!start || !last || +last < +start || +last > +today || +last - +start >= 366 * day) return null;
  const end = new Date(Math.min(+last + day, +asOf));
  return { start, end, asOf, from: businessDate(start), to: businessDate(last), period, basis };
}
export type ReportWindow = NonNullable<ReturnType<typeof reportWindow>>;

export function yuan(cents: bigint | null) {
  if (cents === null) return "未完整核实";
  const abs = cents < BigInt(0) ? -cents : cents;
  return `${cents < BigInt(0) ? "−" : ""}¥${(abs / BigInt(100)).toLocaleString("zh-CN")}.${String(abs % BigInt(100)).padStart(2, "0")}`;
}
