import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CatalogLoading, PreviewNote, TextLink } from "@/components/market/ui";
import { OrderStatusLabel, orderMoney } from "@/components/orders/details";
import { requireViewer } from "@/lib/auth/viewer";
import { orderReference } from "@/lib/orders/validation";
import { findOwnedOrder } from "@/server/orders/read";
import { manualChannel, manualChannelLabels, mockPaymentEnabled } from "@/server/payments/config";
import { MockPayButton } from "@/components/payments/actions";

export const metadata: Metadata = { title: "付款结果", robots: { index: false } };

const descriptions = {
  AWAITING_PAYMENT: "本订单尚未核验到账。",
  PAYMENT_PENDING: "正在核验渠道结果，请勿重复付款。",
  PAID: "款项已核验到账，订单等待采购处理。",
  PAID_ON_HOLD: "款项已核验到账，供货条件正在核查，请勿重复付款。",
  PROCUREMENT_IN_PROGRESS: "款项已核验到账，采购正在处理。",
  AWAITING_DELIVERY: "已确认履约安排，请查看订单交付进度。",
  AWAITING_ACCEPTANCE: "商品已交付，请在订单中确认验收。",
  PAYMENT_EXCEPTION: "付款需要人工核查，请勿重复付款。",
  REFUND_PENDING: "已登记整单退款申请，请在售后查看进度。",
  REFUNDED: "渠道已核验整单退款。",
  EXPIRED: "订单已过期。已付款时，请等待渠道核查。",
  CANCELLED: "该订单已取消。已付款时，请等待渠道核查。",
  COMPLETED: "该订单已完成。",
};

async function PaymentResult({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireViewer();
  const input = orderReference.safeParse((await params).id);
  if (!input.success) notFound();
  const order = await findOwnedOrder(viewer.id, input.data);
  if (!order?.item) notFound();

  return <div className="wrap page-space">
    <TextLink href={`/account/orders/${order.id}`}>返回订单详情</TextLink>
    <header className="page-heading"><h1>付款结果</h1><p>{order.number}</p></header>
    <section className="form-panel auth-panel">
      <h2>核验状态</h2>
      <OrderStatusLabel state={order.state} />
      {order.simulated && <PreviewNote>开发模拟 · 无实际收款。</PreviewNote>}
      <p className="admin-count">{descriptions[order.state]}</p>
      <dl className="summary-list"><div><dt>订单总额</dt><dd>{orderMoney(order.totalCents)} CNY</dd></div>
        {manualChannel && order.state === "AWAITING_PAYMENT" && <>
          <div><dt>收款主体</dt><dd>{manualChannel.entity}</dd></div>
          <div><dt>正式渠道</dt><dd>{manualChannelLabels[manualChannel.channel]}</dd></div>
          <div><dt>收款说明</dt><dd>{manualChannel.destination}</dd></div>
          <div><dt>订单附言</dt><dd>{order.number}</dd></div>
        </>}
      </dl>
      {mockPaymentEnabled && (order.state === "AWAITING_PAYMENT" || order.state === "PAYMENT_PENDING") &&
        <MockPayButton id={order.id} checking={order.state === "PAYMENT_PENDING"} />}
      {order.state === "AWAITING_PAYMENT" && !manualChannel && !mockPaymentEnabled &&
        <PreviewNote>正式支付尚未开放。</PreviewNote>}
    </section>
  </div>;
}

export default function PaymentResultPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<CatalogLoading detail />}><PaymentResult {...props} /></Suspense>;
}
