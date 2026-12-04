import { AcceptForm, ProtectedAccess, RecipientForm, RefundRequestForm } from "./forms";
import { PreviewNote } from "@/components/market/ui";
import { orderDate } from "@/components/orders/details";
import { deliveryEventLabels, deliveryKindLabels, deliveryStatusLabels, procurementStatusLabels } from "@/lib/fulfillment/labels";
import { ownedFulfillment } from "@/server/fulfillment/read";

export async function OrderFulfillment({ buyerId, id }: { buyerId: string; id: string }) {
  const order = await ownedFulfillment(buyerId, id);
  const paid = order?.payments[0];
  if (!order?.item || !paid) return null;
  const { procurement, recipient, delivery } = order;
  const latest = delivery?.versions[0];
  const physical = order.item.deliveryKind === "PHYSICAL";
  const frozen = order.refunds.length > 0;
  const refunded = order.refunds.some(({ status }) => status === "SUCCEEDED");
  const procurementLabel = procurement?.attempts.length || procurement?.spends.length ? "待核查" : procurement ? procurementStatusLabels[procurement.status] : null;
  return <div className="fulfillment-stack">
    <section className="form-panel"><h2>订单进度</h2>
      <ol className="fulfillment-timeline">
        <li><strong>付款已核验</strong>{paid.verifiedAt && <p>{orderDate(paid.verifiedAt)}</p>}</li>
        {procurementLabel && <li><strong>采购 · {procurementLabel}</strong>
          {procurement?.purchasedAt && <p>{orderDate(procurement.purchasedAt)}</p>}</li>}
        {delivery && <li><strong>交付 · {deliveryStatusLabels[delivery.status]}</strong>
          {delivery.deliveredAt && <p>{orderDate(delivery.deliveredAt)}</p>}</li>}
        {delivery?.acceptedAt && <li><strong>已确认验收</strong><p>{orderDate(delivery.acceptedAt)}</p></li>}
      </ol>
    </section>
    {physical && <section className="form-panel"><h2>收货资料</h2>
      {recipient && <p>已确认 · {orderDate(recipient.confirmedAt)}</p>}
      {!frozen && order.status === "OPEN" && procurement?._count.attempts === 0 &&
        <RecipientForm id={id} />}
      {!recipient && <p className="field-hint">采购前需要确认收货人、电话和地址。</p>}
    </section>}
    {delivery && <section className="form-panel"><h2>{deliveryKindLabels[order.item.deliveryKind]}</h2>
      <ol className="fulfillment-timeline">
        {delivery.versions.map((version) => <li key={version.id}>
          <strong>{deliveryEventLabels[version.event]} · 第 {version.version} 版</strong>
          <p>{orderDate(version.occurredAt)}</p><p>{version.summary}</p>
          {version.instructions && <p className="fulfillment-sensitive">{version.instructions}</p>}
          {version.carrier && <p>{version.carrier} · {version.trackingRef}</p>}
          {version.expiresAt && <p>有效期至 {orderDate(version.expiresAt)}</p>}
          {!refunded && version.secretKind && <ProtectedAccess id={id} versionId={version.id}
            mode={version.secretKind === "ACTIVATION_CODE" ? "credential" : "download"} />}
        </li>)}
      </ol>
      {!frozen && !procurement?.spends.length && delivery.status === "DELIVERED" && latest &&
        <AcceptForm id={id} versionId={latest.id} physical={physical} />}
    </section>}
    <section className="form-panel"><h2>售后</h2>
      {frozen ? <PreviewNote>{refunded ? "退款已确认。" : "退款诉求已登记，等待人工核查。"}</PreviewNote> : <details>
        <summary>退款诉求</summary><RefundRequestForm id={id} />
      </details>}
    </section>
  </div>;
}
