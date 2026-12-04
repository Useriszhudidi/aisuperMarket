import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import type { DeliveryEventKind } from "@prisma/client";
import { AdminShell } from "@/components/admin/shell";
import { DeliveryForm } from "@/components/fulfillment/forms";
import { CatalogLoading, PreviewNote, TextLink } from "@/components/market/ui";
import { orderDate } from "@/components/orders/details";
import { requireStaff } from "@/lib/auth/viewer";
import { deliveryEventLabels, deliveryKindLabels, deliveryStatusLabels } from "@/lib/fulfillment/labels";
import { orderReference } from "@/lib/orders/validation";
import { deliveryDetail } from "@/server/fulfillment/read";
import { canOperateFulfillment } from "@/server/fulfillment/transaction";

type Props = { params: Promise<{ id: string }> };

async function Detail({ params }: Props) {
  const viewer = await requireStaff(canOperateFulfillment);
  const id = orderReference.safeParse((await params).id);
  if (!id.success) notFound();
  const order = await deliveryDetail(id.data);
  if (!order?.item) notFound();
  const delivery = order.delivery;
  const kind = order.item.deliveryKind;
  const status = delivery?.status ?? "PENDING";
  const latest = delivery?.versions[0];
  const events: DeliveryEventKind[] = status !== "PENDING" ? ["SUPPLEMENT"]
    : kind === "PHYSICAL" ? [latest?.event === "SHIPPED" ? "SIGNED" : "SHIPPED"]
    : kind === "CUSTOM_PROJECT" ? ["MILESTONE", "HANDOVER"] : ["HANDOVER"];

  return <AdminShell role={viewer.role} current="deliveries" title="交付详情">
    <TextLink href="/admin/deliveries">返回交付管理</TextLink>
    <div className="fulfillment-stack">
      <section className="form-panel"><h2>{order.item.productName} · {order.item.skuName}</h2>
        {order.payments[0]?.provider === "mock" && <PreviewNote>开发模拟 · 演示交付。</PreviewNote>}
        <dl className="summary-list">
          <div><dt>订单号</dt><dd>{order.number}</dd></div>
          <div><dt>交付类型</dt><dd>{deliveryKindLabels[kind]}</dd></div>
          <div><dt>交付状态</dt><dd>{deliveryStatusLabels[status]}</dd></div>
          {delivery?.acceptedAt && <div><dt>验收时间</dt><dd>{orderDate(delivery.acceptedAt)}</dd></div>}
        </dl>
      </section>
      {order.refunds.length || order.procurement?.spends.length
        ? <PreviewNote>{order.refunds.length ? "订单存在退款冻结，暂不能新增交付。" : "采购支出待核查，暂不能新增交付。"}</PreviewNote> :
        <section className="form-panel"><h2>{status === "PENDING" ? "登记商品交付" : "登记补交付"}</h2>
          <DeliveryForm key={latest?.id ?? id.data} id={order.id} requestId={randomUUID()} kind={kind} events={events} />
        </section>}
      <section className="form-panel"><h2>交付记录</h2>
        {delivery?.versions.length ? <ol className="fulfillment-timeline">
          {delivery.versions.map((version) => <li key={version.id}>
            <strong>{deliveryEventLabels[version.event]} · 第 {version.version} 版</strong>
            <p>{version.actor.name} · {orderDate(version.occurredAt)}</p><p>{version.summary}</p>
            {version.trackingRef && <p>{version.carrier} · {version.trackingRef}</p>}
            {version.evidenceRef && <p>凭证引用 {version.evidenceRef}</p>}
            {version.secretKind && <p className="field-hint">受保护资料已保存，交付客户可主动获取。</p>}
          </li>)}
        </ol> : <p className="field-hint">尚无交付记录。</p>}
      </section>
    </div>
  </AdminShell>;
}

export default function Page(props: Props) { return <Suspense fallback={<CatalogLoading detail />}><Detail {...props} /></Suspense>; }
