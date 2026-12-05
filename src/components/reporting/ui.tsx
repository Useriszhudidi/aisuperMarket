import type { ReactNode } from "react";
import { StatePanel } from "@/components/market/ui";
import { orderDate } from "@/components/orders/details";
import { env } from "@/lib/env";
import { reportBases, reportPeriods, reportZone, yuan, type ReportQuery } from "@/lib/reporting/period";
import type { ReportOptions } from "@/server/reporting/queries";

export function reportParams(range: ReportOptions, extra: Record<string, string> = {}) {
  return new URLSearchParams({ period: range.period, from: range.from, to: range.to,
    basis: range.basis, scope: range.demo ? "DEMO" : "LIVE", ...extra });
}
export function displayMoney(value: bigint | number) { return yuan(BigInt(value)); }
export const valueOrDash = (value: bigint | null) => value === null ? "—" : yuan(value);
export function ratio(value: number, total: number) {
  return total > 0 ? `${(100 * value / total).toFixed(1)}%（${value}/${total}）` : "—";
}

export function ReportFilters({ path, range, query, cash = false, basis = true, children }: {
  path: string; range?: ReportOptions; query?: ReportQuery; cash?: boolean; basis?: boolean; children?: ReactNode;
}) {
  return <form className="form-panel report-filters" action={path} aria-label="筛选报表">
    <label className="field"><span>统计日期</span><select name="period" defaultValue={range?.period ?? "custom"}>
      {Object.entries(reportPeriods).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
    </select></label>
    <label className="field"><span>自定义开始</span><input name="from" type="date" defaultValue={range?.from ?? (typeof query?.from === "string" ? query.from : "")} /></label>
    <label className="field"><span>自定义结束</span><input name="to" type="date" defaultValue={range?.to ?? (typeof query?.to === "string" ? query.to : "")} /></label>
    {basis && <label className="field"><span>统计口径</span><select name="basis" defaultValue={range?.basis ?? (cash ? "cash" : "order")}>
      {Object.entries(reportBases).filter(([key]) => cash || key !== "cash").map(([key, label]) => <option value={key} key={key}>{label}</option>)}
    </select></label>}
    {env.NODE_ENV !== "production" && <label className="field"><span>数据范围</span><select name="scope" defaultValue={range?.demo ? "DEMO" : "LIVE"}>
      <option value="LIVE">正式经营</option><option value="DEMO">开发演示</option>
    </select></label>}
    {children}
    <button type="submit" className="button button-primary">应用筛选</button>
  </form>;
}

export function InvalidReport({ path, query, cash = false }: { path: string; query: ReportQuery; cash?: boolean }) {
  return <><ReportFilters path={path} query={query} cash={cash} />
    <StatePanel title="请选择有效日期" description="日期范围最长 366 天，结束日期不得晚于今天。" kind="error" /></>;
}
export function ReportMeta({ range, basis }: { range: ReportOptions; basis?: string }) {
  return <p className="report-meta">
    {range.demo && <span className="admin-state" data-state="PAUSED">开发演示</span>}
    <span>{basis ?? reportBases[range.basis]} · {range.from} 至 {range.to}</span>
    <span>截止 {orderDate(range.asOf)} · {reportZone}</span>
  </p>;
}

export function Metrics({ entries }: { entries: { label: string; value: ReactNode; hint?: string }[] }) {
  return <dl className="report-metrics">{entries.map((entry) => <div className="form-panel" key={entry.label}>
    <dt>{entry.label}</dt><dd>{entry.value}</dd>{entry.hint && <dd className="field-hint">{entry.hint}</dd>}
  </div>)}</dl>;
}
export function ReportTable({ label, captions, rows }: {
  label: string; captions: string[]; rows: { id: string; cells: ReactNode[] }[];
}) {
  return rows.length ? <div className="admin-table-scroll" role="region" aria-label={label} tabIndex={0}>
    <table className="admin-table"><thead><tr>{captions.map((caption) => <th key={caption} scope="col">{caption}</th>)}</tr></thead>
      <tbody>{rows.map(({ id, cells }) => <tr key={id}>{cells.map((cell, index) => index === 0 ?
        <th scope="row" key={index}>{cell}</th> : <td key={index}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </div> : <StatePanel title="暂无数据" description="当前筛选范围内没有符合条件的记录。" />;
}

export function Trend({ rows, labels }: { rows: { date: string; first: bigint; second?: bigint }[]; labels: [string, string?] }) {
  if (!rows.length) return <p className="field-hint">暂无趋势数据。</p>;
  let max = BigInt(1);
  for (const row of rows) {
    if (row.first > max) max = row.first;
    if (row.second !== undefined && row.second > max) max = row.second;
  }
  const first = rows[0].date;
  const last = rows.at(-1)!.date;
  const initial = +new Date(first);
  const span = Math.max(86_400_000, +new Date(last) - initial);
  const x = (d: string) => 12 + 560 * (+new Date(d) - initial) / span;
  const y = (v: bigint) => 114 - Number(v * BigInt(1000) / max) / 10;
  const points = (series: "first" | "second") => rows.map((row) => `${x(row.date)},${y(row[series] ?? BigInt(0))}`).join(" ");
  return <figure className="report-chart">
    <svg viewBox="0 0 584 126" role="img" aria-label={labels.filter(Boolean).join("与") + "趋势"}>
      <path d="M12 14v100h560M12 64h560" stroke="var(--line)" fill="none" />
      <polyline points={points("first")} fill="none" stroke="var(--brand)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
      {labels[1] && <polyline points={points("second")} fill="none" stroke="var(--error)" strokeWidth="2" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />}
      {rows.length === 1 && <circle cx={x(first)} cy={y(rows[0].first)} r="4" fill="var(--brand)" />}
      {rows.length === 1 && labels[1] && <circle cx={x(first)} cy={y(rows[0].second ?? BigInt(0))} r="3" fill="var(--error)" />}
    </svg>
    <figcaption><span>{first}{first !== last && ` 至 ${last}`}</span><span>{labels[0]}{labels[1] && ` · 虚线为${labels[1]}`}</span></figcaption>
  </figure>;
}

export function ExportButton({ dataset, range, extra = {}, label = "导出 CSV" }: {
  dataset: string; range: ReportOptions; extra?: Record<string, string>; label?: string;
}) {
  return <form action={`/api/admin/reports/${dataset}?${reportParams(range, extra)}`} method="post">
    <button className="button button-secondary" type="submit">{label}</button>
  </form>;
}
