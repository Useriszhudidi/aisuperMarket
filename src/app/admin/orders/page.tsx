import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { OrderStatusLabel, OrderTerms, orderDate, orderMoney } from "@/components/orders/details";
import { OrderList } from "@/components/orders/order-list";
import { requireStaff } from "@/lib/auth/viewer";
import { orderReference } from "@/lib/orders/validation";
import { canVerifyManual } from "@/server/payments/config";
import { findStaffOrder, listOrders } from "@/server/orders/read";

export const metadata: Metadata = { title: "订单管理", robots: { index: false } };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function OrderAdmin({ searchParams }: Props) {
  const viewer = await requireStaff();
  const query = await searchParams;
  if (query.id !== undefined) {
    const parsed = orderReference.safeParse(query.id);
    if (!parsed.success) notFound();
    const order = await findStaffOrder(parsed.data);
    if (!order?.item) notFound();
    const item = order.item;

    return <AdminShell title="订单详情" current="orders" role={viewer.role}>
      <TextLink href="/admin/orders">返回订单管理</TextLink>
      <div className="form-layout">
        <section className="form-panel">
          <h2>{order.number}</h2>
          <OrderStatusLabel state={order.state} />
          <OrderTerms item={item} />
        </section>
        <aside className="form-aside">
          <h2>下单快照</h2>
          <dl className="summary-list">
            <div><dt>客户</dt><dd>{order.buyer.name}</dd></div>
            <div><dt>总价</dt><dd>{orderMoney(order.totalCents)} CNY</dd></div>
            <div><dt>成本估计</dt><dd>{orderMoney(item.estimatedCostCents)} CNY</dd></div>
            <div><dt>供应商方案</dt><dd>{item.supplierName} · {item.supplierOfferLabel}</dd></div>
            <div><dt>供货时效</dt><dd>{item.supplyLeadTime}</dd></div>
            <div><dt>供货有效期</dt><dd>{orderDate(item.supplyValidUntil)}</dd></div>
          </dl>
          {canVerifyManual(viewer.role, viewer.id) && <TextLink href={`/admin/payments?orderId=${order.id}`}>核验正式商户流水</TextLink>}
        </aside>
      </div>
    </AdminShell>;
  }

  return <AdminShell title="订单管理" current="orders" role={viewer.role}>
    <OrderList list={await listOrders({ staff: true }, query)} staff />
  </AdminShell>;
}

export default function AdminOrdersPage(props: Props) {
  return <Suspense fallback={<CatalogLoading />}><OrderAdmin {...props} /></Suspense>;
}
