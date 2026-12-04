import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { TicketList } from "@/components/aftercare/support";
import { CatalogLoading } from "@/components/market/ui";
import { requireStaff } from "@/lib/auth/viewer";
import { listSupport } from "@/server/aftercare/read";
import { canReadSupport } from "@/server/aftercare/support";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Content({ searchParams }: Props) {
  const viewer = await requireStaff(canReadSupport);
  const result = await listSupport({ staff: viewer.role }, await searchParams);
  return <AdminShell role={viewer.role} current="support" title="售后管理"><TicketList result={result} staff /></AdminShell>;
}

export default function Page(props: Props) {
  return <Suspense fallback={<CatalogLoading />}><Content {...props} /></Suspense>;
}
