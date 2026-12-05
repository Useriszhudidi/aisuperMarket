import { randomUUID } from "node:crypto";
import { Suspense } from "react";
import { CreateTicketForm } from "@/components/aftercare/forms";
import { TicketList } from "@/components/aftercare/support";
import { CatalogLoading, StatePanel, TextLink } from "@/components/market/ui";
import { requireViewer } from "@/lib/auth/viewer";
import { supportKinds } from "@/lib/aftercare/validation";
import { orderReference } from "@/lib/orders/validation";
import { listSupport, supportOrders } from "@/server/aftercare/read";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Content({ searchParams }: Props) {
  const viewer = await requireViewer();
  const query = await searchParams;
  const selected = orderReference.safeParse(query.order).data;
  const kind = supportKinds.find((entry) => entry === query.kind);
  const [result, orders] = await Promise.all([listSupport({ buyerId: viewer.id }, query), supportOrders(viewer.id, selected)]);
  return <div className="wrap page-space">
    <header className="page-heading"><h1>我的售后</h1></header>
    <TextLink href="/account/orders">查看我的订单</TextLink>
    <TicketList result={result} staff={false} />
    <section className="form-panel" id="new-ticket"><h2>发起售后</h2>
      {orders.length ? <CreateTicketForm requestKey={randomUUID()} initialKind={kind} selected={selected}
        orders={orders.map((order) => ({ id: order.id, display: `${order.item?.productName ?? "订单"} · ${order.number}` }))} />
        : <StatePanel title="暂无关联订单" description="下单后可从订单详情发起售后。" />}
    </section>
  </div>;
}

export default function Page(props: Props) {
  return <Suspense fallback={<CatalogLoading />}><Content {...props} /></Suspense>;
}
