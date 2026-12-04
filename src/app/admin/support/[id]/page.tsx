import { Suspense } from "react";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/admin/shell";
import { TicketContent } from "@/components/aftercare/support";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { requireStaff } from "@/lib/auth/viewer";
import { orderReference } from "@/lib/orders/validation";
import { supportDetail } from "@/server/aftercare/read";
import { canReadSupport } from "@/server/aftercare/support";
import { canOperateFulfillment } from "@/server/fulfillment/transaction";

type Props = { params: Promise<{ id: string }> };

async function Detail({ params }: Props) {
  const viewer = await requireStaff(canReadSupport);
  const id = orderReference.safeParse((await params).id);
  if (!id.success) notFound();
  const ticket = await supportDetail({ staff: viewer.role }, id.data);
  if (!ticket) notFound();
  const writable = canOperateFulfillment(viewer.role);
  const canHandle = writable && (ticket.assignedId === viewer.id || (Boolean(ticket.assignedId) && viewer.role === "ADMIN"));
  return <AdminShell role={viewer.role} current="support" title="售后工单">
    <TextLink href="/admin/support">返回售后管理</TextLink>
    <TicketContent ticket={ticket} staff writable={writable} canHandle={canHandle} />
  </AdminShell>;
}

export default function Page(props: Props) {
  return <Suspense fallback={<CatalogLoading detail />}><Detail {...props} /></Suspense>;
}
