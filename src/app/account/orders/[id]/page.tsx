import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CatalogLoading, PreviewNote, TextLink } from "@/components/market/ui";
import { CancelOrderButton } from "@/components/orders/actions";
import { OrderStatusLabel, OrderTerms, orderDate, orderMoney } from "@/components/orders/details";
import { requireViewer } from "@/lib/auth/viewer";
import { orderReference } from "@/lib/orders/validation";
import { findOwnedOrder } from "@/server/orders/read";

export const metadata: Metadata = { title: "订单详情", robots: { index: false } };

async function OrderContent({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireViewer();
  const input = orderReference.safeParse((await params).id);
  if (!input.success) notFound();
  const order = await findOwnedOrder(viewer.id, input.data);
  if (!order?.item) notFound();

  return <div className="wrap page-space">
    <TextLink href="/account/orders">返回我的订单</TextLink>
    <header className="page-heading"><h1>订单详情</h1><p>{order.number}</p></header>
    <div className="form-layout">
      <section className="form-panel"><h2>下单时确认的条款</h2><OrderTerms item={order.item} /></section>
      <aside className="form-aside">
        <h2>订单状态</h2><OrderStatusLabel state={order.state} />
        <dl className="summary-list">
          <div><dt>订单总价</dt><dd>{orderMoney(order.totalCents)} CNY</dd></div>
          <div><dt>创建时间</dt><dd>{orderDate(order.createdAt)}</dd></div>
          <div><dt>有效期至</dt><dd>{orderDate(order.expiresAt)}</dd></div>
          {order.cancelledAt && <div><dt>取消时间</dt><dd>{orderDate(order.cancelledAt)}</dd></div>}
        </dl>
        {order.state === "AWAITING_PAYMENT" && <PreviewNote>正式支付暂未开放。</PreviewNote>}
        {order.canCancel && <div className="order-actions"><CancelOrderButton orderId={order.id} /></div>}
      </aside>
    </div>
  </div>;
}

export default function OrderPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<CatalogLoading detail />}><OrderContent {...props} /></Suspense>;
}
