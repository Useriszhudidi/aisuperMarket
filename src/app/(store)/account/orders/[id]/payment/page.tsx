import { toDataURL } from "qrcode";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CatalogLoading, PreviewNote, TextLink } from "@/components/market/ui";
import { OrderStatusLabel, orderDate, orderMoney } from "@/components/orders/details";
import { requireViewer } from "@/lib/auth/viewer";
import { orderReference } from "@/lib/orders/validation";
import { findOwnedOrder } from "@/server/orders/read";
import { manualChannel, manualChannelLabels, mockPaymentEnabled } from "@/server/payments/config";
import { weChatCheckoutOpen, weChatConfig } from "@/server/payments/wechat/config";
import { readWeChatCheckout } from "@/server/payments/wechat/lifecycle";
import { WeChatActions } from "@/components/payments/wechat";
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

  const native = await readWeChatCheckout(order.id, viewer.id);
  const waiting = order.state === "AWAITING_PAYMENT" || order.state === "PAYMENT_PENDING";
  const qr = order.state === "PAYMENT_PENDING" && native?.codeUrl
    ? await toDataURL(native.codeUrl, { width: 240, margin: 4, errorCorrectionLevel: "M" }) : null;

  return <div className="wrap page-space">
    <TextLink href={`/account/orders/${order.id}`}>返回订单详情</TextLink>
    <header className="page-heading"><h1>付款结果</h1><p>{order.item.productName} · {order.item.skuName}</p></header>
    <section className="form-panel payment-panel" aria-labelledby="payment-amount">
      <div className="transaction-highlight">
        <div><h2 id="payment-amount">订单总额</h2><p className="order-total">{orderMoney(order.totalCents)} <span className="field-hint">CNY</span></p></div>
      </div>
      <dl className="summary-list payment-summary">
        <div><dt>付款截止时间</dt><dd>{orderDate(native?.expiresAt ?? order.expiresAt)}</dd></div>
        <div><dt>订单号</dt><dd className="transaction-number">{order.number}</dd></div>
        {(native || weChatCheckoutOpen) && <div><dt>支付渠道</dt><dd>微信支付 · 扫码</dd></div>}
        {mockPaymentEnabled && <div><dt>支付渠道</dt><dd>开发模拟</dd></div>}
        {manualChannel && order.state === "AWAITING_PAYMENT" && <>
          <div><dt>收款主体</dt><dd>{manualChannel.entity}</dd></div>
          <div><dt>正式渠道</dt><dd>{manualChannelLabels[manualChannel.channel]}</dd></div>
          <div><dt>收款说明</dt><dd>{manualChannel.destination}</dd></div>
          <div><dt>订单附言</dt><dd>{order.number}</dd></div>
        </>}
      </dl>
      <h2>核验状态</h2>
      <OrderStatusLabel state={qr ? "AWAITING_PAYMENT" : order.state} />
      {(order.simulated || (weChatCheckoutOpen && weChatConfig?.isolated)) && <PreviewNote>{native || (weChatCheckoutOpen && weChatConfig?.isolated) ? "隔离验收 · 无真实资金交易。" : "开发模拟 · 无实际收款。"}</PreviewNote>}
      <p className="admin-count">{qr ? "请用微信扫一扫完成付款。" : native?.cancelling && waiting ? "正在核验微信关单结果，请勿付款。" : descriptions[order.state]}</p>
      {mockPaymentEnabled && (order.state === "AWAITING_PAYMENT" || order.state === "PAYMENT_PENDING") &&
        <MockPayButton id={order.id} checking={order.state === "PAYMENT_PENDING"} />}
      {native?.status === "CLOSED" && <PreviewNote>微信支付订单已关闭。</PreviewNote>}
      {waiting && (native?.status === "REVIEW" || native?.status === "PENDING") && !native.cancelling &&
        <PreviewNote>微信支付结果待核验，请勿重复付款。</PreviewNote>}
      {waiting && (native ? native.status !== "CLOSED" && native.status !== "CAPTURED" : weChatCheckoutOpen) &&
        <WeChatActions id={order.id} qr={qr} expiresAt={+(native?.expiresAt ?? order.expiresAt)}
          canStart={weChatCheckoutOpen && !native && order.state === "AWAITING_PAYMENT"} />}
      {order.state === "AWAITING_PAYMENT" && !manualChannel && !mockPaymentEnabled && !weChatCheckoutOpen &&
        <PreviewNote>正式支付尚未开放。</PreviewNote>}
    </section>
  </div>;
}

export default function PaymentResultPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<CatalogLoading detail />}><PaymentResult {...props} /></Suspense>;
}
