import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CatalogLoading, PreviewNote, TextLink } from "@/components/market/ui";
import { OrderFulfillment } from "@/components/fulfillment/order";
import { CancelOrderButton } from "@/components/orders/actions";
import { OrderStatusLabel, OrderTerms, orderDate, orderMoney } from "@/components/orders/details";
import { requireViewer } from "@/lib/auth/viewer";
import { orderReference } from "@/lib/orders/validation";
import { mockPaymentEnabled, manualChannel } from "@/server/payments/config";
import { weChatCheckoutOpen } from "@/server/payments/wechat/config";
import { MockPayButton } from "@/components/payments/actions";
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
    <header className="page-heading"><h1>订单详情</h1><p className="transaction-number">{order.number}</p></header>
    <section className="form-panel order-overview" aria-labelledby="order-status">
      <div className="transaction-highlight">
        <div><h2 id="order-status">订单状态</h2><OrderStatusLabel state={order.state} /></div>
        <div><p className="field-hint">订单总价</p><p className="order-total">{orderMoney(order.totalCents)} <span className="field-hint">CNY</span></p></div>
      </div>
      {order.simulated && <PreviewNote>开发模拟 · 无实际收款。</PreviewNote>}
      <p className="order-product">{order.item.productName} · {order.item.skuName}</p>
      <dl className="summary-list order-dates">
        <div><dt>创建时间</dt><dd>{orderDate(order.createdAt)}</dd></div>
        <div><dt>付款截止时间</dt><dd>{orderDate(order.expiresAt)}</dd></div>
        {order.cancelledAt && <div><dt>取消时间</dt><dd>{orderDate(order.cancelledAt)}</dd></div>}
      </dl>
      <div className="customer-actions">
        {order.state === "AWAITING_PAYMENT" && !mockPaymentEnabled && !manualChannel && !weChatCheckoutOpen && <PreviewNote>正式支付暂未开放。</PreviewNote>}
        {mockPaymentEnabled && order.state === "AWAITING_PAYMENT" && <MockPayButton id={order.id} />}
        <TextLink href={`/account/orders/${order.id}/payment`}>{order.state === "AWAITING_PAYMENT" && weChatCheckoutOpen ? "前往微信支付"
          : manualChannel && order.state === "AWAITING_PAYMENT" ? "查看正式收款说明" : "查看付款结果"}</TextLink>
        <TextLink href={`/account/support?order=${order.id}#new-ticket`}>联系售后</TextLink>
        {order.weChatClosing && <PreviewNote>已申请取消，正在核验微信关单结果。</PreviewNote>}
        {order.canCancel && <div className="order-actions"><CancelOrderButton orderId={order.id} /></div>}
      </div>
    </section>
    <div className="fulfillment-stack">
      <OrderFulfillment buyerId={viewer.id} id={order.id} />
      <section className="form-panel"><h2>下单时确认的条款</h2><OrderTerms item={order.item} /></section>
    </div>
  </div>;
}

export default function OrderPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<CatalogLoading detail />}><OrderContent {...props} /></Suspense>;
}
