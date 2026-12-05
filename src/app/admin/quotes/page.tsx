import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { QuoteList } from "@/components/demands/details";
import { CatalogLoading } from "@/components/market/ui";
import { requireStaff } from "@/lib/auth/viewer";
import { listQuotes, type DemandQuery } from "@/server/demands/read";
import { canOperateDemand } from "@/server/demands/write";

type Props = { searchParams: Promise<DemandQuery> };
async function Content({ searchParams }: Props) {
  await requireStaff(canOperateDemand);
  const result = await listQuotes(await searchParams);
  return <AdminShell title="报价管理"><QuoteList result={result} /></AdminShell>;
}
export default function Page(props: Props) {
  return <Suspense fallback={<CatalogLoading />}><Content {...props} /></Suspense>;
}
