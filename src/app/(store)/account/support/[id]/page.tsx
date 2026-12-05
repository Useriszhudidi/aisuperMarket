import { Suspense } from "react";
import { notFound } from "next/navigation";
import { TicketContent } from "@/components/aftercare/support";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { requireViewer } from "@/lib/auth/viewer";
import { orderReference } from "@/lib/orders/validation";
import { supportDetail } from "@/server/aftercare/read";

type Props = { params: Promise<{ id: string }> };

async function Detail({ params }: Props) {
  const viewer = await requireViewer();
  const id = orderReference.safeParse((await params).id);
  if (!id.success) notFound();
  const ticket = await supportDetail({ buyerId: viewer.id }, id.data);
  if (!ticket) notFound();
  return <div className="wrap page-space"><TextLink href="/account/support">返回我的售后</TextLink>
    <header className="page-heading"><h1>售后详情</h1></header>
    <TicketContent ticket={ticket} staff={false} />
  </div>;
}

export default function Page(props: Props) {
  return <Suspense fallback={<CatalogLoading detail />}><Detail {...props} /></Suspense>;
}
