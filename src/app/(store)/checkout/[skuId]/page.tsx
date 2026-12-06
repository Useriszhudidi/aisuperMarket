import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { CatalogLoading, PreviewNote, StatePanel, TextLink } from "@/components/market/ui";
import { CheckoutForm } from "@/components/orders/actions";
import { OrderTerms, orderMoney } from "@/components/orders/details";
import { getPageViewer } from "@/lib/auth/viewer";
import { HttpError } from "@/lib/http";
import { orderReference } from "@/lib/orders/validation";
import { readCheckout } from "@/server/orders/checkout";
import { manualChannel } from "@/server/payments/config";
import { weChatCheckoutOpen, weChatConfig } from "@/server/payments/wechat/config";
import { checkoutOpen } from "@/server/orders/policy";

export const metadata: Metadata = { title: "确认订单", robots: { index: false } };

async function CheckoutContent({ params }: { params: Promise<{ skuId: string }> }) {
  const sku = orderReference.safeParse((await params).skuId);
  if (!sku.success) notFound();
  if (!checkoutOpen) return <div className="wrap page-space">
    <StatePanel heading="h1" title="暂不可在线购买" description="正式支付渠道尚未开通。"
      action={<TextLink href="/market">返回商品目录</TextLink>} />
  </div>;
  const viewer = await getPageViewer();
  if (!viewer) redirect(`/login?next=${encodeURIComponent(`/checkout/${sku.data}`)}`);

  let quote: Awaited<ReturnType<typeof readCheckout>>;
  try {
    quote = await readCheckout(viewer.id, sku.data);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    return <div className="wrap page-space">
      <StatePanel heading="h1" icon="info" title="暂不可结账" description={error.message}
        action={<TextLink href="/market">返回商品目录</TextLink>} />
    </div>;
  }

  return <div className="wrap page-space">
    <header className="page-heading"><h1>确认订单</h1><p>请核对商品规格、总价和交易条款。</p></header>
    <div className="form-layout">
      <section className="form-panel">
        <h2>商品与交付</h2>
        <OrderTerms item={quote.customer} />
        <TextLink href={`/product/${quote.customer.productSlug}?sku=${quote.customer.skuId}`}>返回商品详情</TextLink>
      </section>
      <aside className="form-aside">
        <h2>订单总价</h2>
        <p className="order-total">{orderMoney(quote.customer.unitPriceCents)} <span className="field-hint">CNY</span></p>
        {manualChannel ? <p className="field-hint">收款主体为 {manualChannel.entity}。提交订单后可查看正式收款说明。</p> :
          weChatCheckoutOpen && !quote.demo ? <><p className="field-hint">提交订单后可用微信扫码付款，请留意订单的付款截止时间。</p>
              {weChatConfig?.isolated && <PreviewNote>隔离验收 · 无真实资金交易。</PreviewNote>}</> :
          <><PreviewNote>{quote.demo ? "开发演示 · 提交仅生成测试订单。" : "当前为本地结账验证，仅生成订单。"}</PreviewNote>
            <p className="field-hint">提交订单不会收款，正式支付渠道暂未开放。</p></>}
        <CheckoutForm skuId={quote.customer.skuId} confirmation={quote.confirmation} requestId={randomUUID()} />
      </aside>
    </div>
  </div>;
}

export default function CheckoutPage(props: { params: Promise<{ skuId: string }> }) {
  return <Suspense fallback={<CatalogLoading detail />}><CheckoutContent {...props} /></Suspense>;
}
