import { Suspense } from "react";
import { DemandList } from "@/components/demands/details";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { requireViewer } from "@/lib/auth/viewer";
import { listDemands, type DemandQuery } from "@/server/demands/read";

type Props = { searchParams: Promise<DemandQuery> };
async function Content({ searchParams }: Props) {
  const viewer = await requireViewer();
  const result = await listDemands(await searchParams, viewer.id);
  return <div className="wrap page-space customer-list-page">
    <TextLink href="/account">返回个人中心</TextLink>
    <header className="page-heading"><h1>我的需求</h1><p>查看定制需求、报价及订单进度。</p></header>
    <div className="customer-actions"><TextLink href="/enterprise?type=personal">提交个人定制需求</TextLink>
      <TextLink href="/enterprise">提交企业定制需求</TextLink></div>
    <DemandList result={result} staff={false} />
  </div>;
}
export default function Page(props: Props) {
  return <Suspense fallback={<CatalogLoading />}><Content {...props} /></Suspense>;
}
