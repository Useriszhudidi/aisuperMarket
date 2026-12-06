import type { Metadata } from "next";
import { Suspense } from "react";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { OrderList } from "@/components/orders/order-list";
import { requireViewer } from "@/lib/auth/viewer";
import { listOrders } from "@/server/orders/read";

export const metadata: Metadata = { title: "我的订单", robots: { index: false } };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function OrdersContent({ searchParams }: Props) {
  const viewer = await requireViewer();
  const list = await listOrders({ buyerId: viewer.id }, await searchParams);
  return <div className="wrap page-space customer-list-page">
    <TextLink href="/account">个人中心</TextLink>
    <header className="page-heading"><h1>我的订单</h1><p>查询订单状态和下单时确认的条款。</p></header>
    <OrderList list={list} />
  </div>;
}

export default function OrdersPage(props: Props) {
  return <Suspense fallback={<CatalogLoading />}><OrdersContent {...props} /></Suspense>;
}
