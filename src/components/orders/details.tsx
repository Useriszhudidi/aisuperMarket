import { formatYuan } from "@/lib/catalog/format";
import { orderStateLabels, type OrderState } from "@/lib/orders/state";

const date = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short",
});

export const orderDate = (value: Date) => date.format(value);
export const orderMoney = (cents: number) => `¥${formatYuan(cents)}`;

export function OrderStatusLabel({ state }: { state: OrderState }) {
  const tone = state === "PAID" || state === "COMPLETED" || state === "REFUNDED" || state === "AWAITING_ACCEPTANCE" ? "ACTIVE"
    : state === "PAYMENT_PENDING" || state === "REFUND_PENDING" || state === "EXPIRED" || state === "PAID_ON_HOLD" || state === "PAYMENT_EXCEPTION" ? "PAUSED" : state;
  return <span className="admin-state" data-state={tone}>{orderStateLabels[state]}</span>;
}

type Item = {
  productName: string; skuName: string; quantity: number; billingKind: string; billingLabel: string;
  acceptanceCriteria?: string | null; delivery: string; timing: string; limits: string; refundTerms: string; refundPolicyVersion: string;
};

export function OrderTerms({ item, checkout = false }: { item: Item; checkout?: boolean }) {
  return <dl className="summary-list">
    <div><dt>商品</dt><dd>{item.productName}</dd></div>
    <div><dt>{checkout ? "规格与数量" : "规格"}</dt><dd>{item.skuName}{checkout && ` × ${item.quantity}`}</dd></div>
    {!checkout && <div><dt>数量</dt><dd>{item.quantity}</dd></div>}
    <div><dt>计费</dt><dd>{item.billingLabel}{item.billingKind === "FIXED_PERIOD" ? " · 固定周期预付，到期不自动续订" : ""}</dd></div>
    <div><dt>交付内容</dt><dd>{item.delivery}</dd></div>
    <div><dt>预计时效</dt><dd>{item.timing}</dd></div>
    {item.acceptanceCriteria && <div><dt>验收标准</dt><dd>{item.acceptanceCriteria}</dd></div>}
    <div><dt>使用限制</dt><dd>{item.limits}</dd></div>
    <div><dt>退款条款</dt><dd>{item.refundTerms}（版本 {item.refundPolicyVersion}）</dd></div>
  </dl>;
}
