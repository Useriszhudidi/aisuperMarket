import { Suspense } from "react";
import { notFound } from "next/navigation";
import { CustomerDemandView } from "@/components/demands/details";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { requireViewer } from "@/lib/auth/viewer";
import { orderReference } from "@/lib/orders/validation";
import { customerDemand } from "@/server/demands/read";

type Props = { params: Promise<{ id: string }> };
async function Content({ params }: Props) {
  const viewer = await requireViewer();
  const id = orderReference.safeParse((await params).id);
  if (!id.success) notFound();
  const demand = await customerDemand(viewer.id, id.data);
  if (!demand) notFound();
  return <div className="wrap page-space"><TextLink href="/account/demands">返回我的需求</TextLink>
    <header className="page-heading"><h1>需求详情</h1></header>
    <CustomerDemandView demand={demand} />
  </div>;
}
export default function Page(props: Props) {
  return <Suspense fallback={<CatalogLoading detail />}><Content {...props} /></Suspense>;
}
