import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { DemandList } from "@/components/demands/details";
import { DemandActionForm, DemandConditions } from "@/components/demands/forms";
import { CatalogLoading } from "@/components/market/ui";
import { requireStaff } from "@/lib/auth/viewer";
import { listDemands, type DemandQuery } from "@/server/demands/read";
import { canOperateDemand } from "@/server/demands/write";

type Props = { searchParams: Promise<DemandQuery> };
async function Content({ searchParams }: Props) {
  const viewer = await requireStaff(canOperateDemand);
  const result = await listDemands(await searchParams);
  return <AdminShell role={viewer.role} current="demands" title="需求管理">
    <div className="fulfillment-stack">
      <DemandList result={result} staff />
      <details className="form-panel"><summary>录入客户线索</summary>
        <DemandActionForm endpoint="/api/admin/demands/new/create" values={{ attested: true }} label="创建人工线索" mode="manual" next="/admin/demands">
          <label className="field"><span>需求描述</span><textarea name="description" minLength={2} maxLength={1500} required /></label>
          <DemandConditions />
          <label className="field"><span>客户账号标识（选填）</span><input name="buyerId" maxLength={100} /></label>
          <label className="field"><span>合法来源依据编号</span><input name="legalRef" required minLength={2} maxLength={100} /></label>
          <label className="admin-check-row"><input type="checkbox" required /><span>我确认线索信息经合法方式取得，并需要客户本人确认。</span></label>
        </DemandActionForm>
      </details>
    </div>
  </AdminShell>;
}
export default function Page(props: Props) {
  return <Suspense fallback={<CatalogLoading />}><Content {...props} /></Suspense>;
}
