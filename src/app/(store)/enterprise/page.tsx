import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { EnterpriseForm } from "@/components/market/enterprise-form";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { Icon } from "@/components/market/icon";
import { getPageViewer } from "@/lib/auth/viewer";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { orderReference } from "@/lib/orders/validation";
import { validateInquiry } from "@/server/demands/write";

export const metadata: Metadata = { title: "AI 定制与询价" };
type Props = { searchParams: Promise<{ type?: string; sku?: string }> };

async function EnterpriseContent({ searchParams }: Props) {
  const query = await searchParams;
  let inquiry;
  if (query.sku !== undefined) {
    const id = orderReference.safeParse(query.sku);
    if (!id.success) notFound();
    try { inquiry = await validateInquiry(db, id.data); }
    catch (error) { if (error instanceof HttpError && error.status === 404) notFound(); throw error; }
  }
  const personal = query.type === "personal" && !inquiry;
  const fromGuide = query.type === "guide" && !inquiry;
  const title = inquiry ? "商品询价" : personal ? "个人 AI 定制" : "企业 AI 定制";
  const viewer = await getPageViewer();
  return <div className="wrap page-space">
    <nav className="breadcrumbs" aria-label="当前位置"><Link href="/">首页</Link><Icon name="chevron" size={13} />
      <span aria-current="page">{title}</span></nav>
    <header className="page-heading"><h1>{title}</h1><p>描述项目、预算和期望交付，提交后由运营评估方案。</p></header>
    {!inquiry && <div className="order-actions"><TextLink href={personal ? "/enterprise" : "/enterprise?type=personal"}>
      {personal ? "填写企业定制需求" : "填写个人定制需求"}
    </TextLink>{viewer && <TextLink href="/account/demands">我的需求</TextLink>}</div>}
    <EnterpriseForm authenticated={Boolean(viewer)} inquiry={inquiry} personal={personal} fromGuide={fromGuide} />
  </div>;
}

export default function EnterprisePage(props: Props) {
  return <Suspense fallback={<CatalogLoading detail />}><EnterpriseContent {...props} /></Suspense>;
}
