import { Suspense } from "react";
import { notFound } from "next/navigation";
import { CustomerQuoteView } from "@/components/demands/details";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { requireViewer } from "@/lib/auth/viewer";
import { orderReference } from "@/lib/orders/validation";
import { ownedQuote } from "@/server/demands/read";
import { checkoutOpen } from "@/server/orders/policy";

type Props = { params: Promise<{ id: string }> };
async function Content({ params }: Props) {
  const viewer = await requireViewer();
  const id = orderReference.safeParse((await params).id);
  if (!id.success) notFound();
  const quote = await ownedQuote(viewer.id, id.data);
  if (!quote) notFound();
  return <div className="wrap page-space"><TextLink href={`/account/demands/${quote.quote.demandId}`}>返回需求详情</TextLink>
    <header className="page-heading"><h1>报价详情</h1></header>
    <CustomerQuoteView quote={quote} checkout={checkoutOpen} />
  </div>;
}
export default function Page(props: Props) {
  return <Suspense fallback={<CatalogLoading detail />}><Content {...props} /></Suspense>;
}
