import { Suspense } from "react";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/admin/shell";
import { StaffDemandView } from "@/components/demands/details";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { requireStaff } from "@/lib/auth/viewer";
import { orderReference } from "@/lib/orders/validation";
import { staffDemand, supplierOptions, type DemandQuery } from "@/server/demands/read";
import { canOperateDemand } from "@/server/demands/write";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<DemandQuery> };
async function Content({ params, searchParams }: Props) {
  const viewer = await requireStaff(canOperateDemand);
  const id = orderReference.safeParse((await params).id);
  if (!id.success) notFound();
  const demand = await staffDemand(id.data);
  if (!demand) notFound();
  const query = await searchParams;
  const offers = demand.assignee && (demand.assignee.id === viewer.id || viewer.role === "ADMIN") &&
    demand.status !== "CONVERTED" && demand.status !== "CLOSED" ? await supplierOptions(query) : [];
  return <AdminShell role={viewer.role} current="demands" title="需求详情">
    <div className="fulfillment-stack"><TextLink href="/admin/demands">返回需求管理</TextLink>
      <StaffDemandView demand={demand} viewer={viewer} offers={offers} offerSearch={typeof query.offer === "string" ? query.offer.slice(0, 100) : ""} />
    </div>
  </AdminShell>;
}
export default function Page(props: Props) {
  return <Suspense fallback={<CatalogLoading detail />}><Content {...props} /></Suspense>;
}
