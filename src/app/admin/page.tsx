import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { CatalogLoading, StatePanel } from "@/components/market/ui";
import { requireStaff } from "@/lib/auth/viewer";
import { env } from "@/lib/env";
import { operationsDashboard } from "@/server/operations/dashboard";
import type { OpsQuery } from "@/server/operations/filters";

export const metadata: Metadata = { title: "运营工作台" };
type Props = { searchParams: Promise<OpsQuery> };

async function Dashboard({ searchParams }: Props) {
  const viewer = await requireStaff();
  const { cards, scope } = await operationsDashboard(viewer.role, await searchParams);
  const groups = [
    { title: "优先核查", cards: cards.filter(({ urgent, count }) => urgent && count > 0) },
    { title: "日常待办", cards: cards.filter(({ urgent }) => !urgent) },
  ];
  return <AdminShell title="工作台">
    {env.NODE_ENV !== "production" && <nav className="order-actions ops-scope" aria-label="数据范围">
      <Link href="/admin?scope=LIVE" className="button button-secondary" aria-current={scope === "LIVE" ? "page" : undefined}>经营数据</Link>
      <Link href="/admin?scope=DEMO" className="button button-secondary" aria-current={scope === "DEMO" ? "page" : undefined}>开发演示</Link>
    </nav>}
    {groups.map((group) => <section className="ops-queue" key={group.title} aria-label={group.title}>
      <h2>{group.title}</h2>
      {group.cards.length ? <div className="admin-metrics">{group.cards.map((card) =>
        <Link href={card.href} key={card.href} data-urgent={card.urgent}><span>{card.label}</span><strong>{card.count}</strong></Link>)}
      </div> : <StatePanel icon="info" title="暂无优先核查任务" description="支付异常、采购结果未知及超期交付会显示在这里。" />}
    </section>)}
  </AdminShell>;
}

export default function Page(props: Props) {
  return <Suspense fallback={<CatalogLoading />}><Dashboard {...props} /></Suspense>;
}
