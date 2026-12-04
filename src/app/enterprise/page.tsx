import type { Metadata } from "next";
import Link from "next/link";
import { EnterpriseForm } from "@/components/market/enterprise-form";
import { Icon } from "@/components/market/icon";

export const metadata: Metadata = { title: "企业定制" };

export default function EnterprisePage() {
  return <div className="wrap page-space">
    <nav className="breadcrumbs" aria-label="当前位置"><Link href="/">首页</Link><Icon name="chevron" size={13} />
      <span aria-current="page">企业定制</span></nav>
    <header className="page-heading"><h1>企业 AI 定制</h1><p>梳理知识库、流程自动化或团队部署需求，为后续方案评估准备项目信息。</p></header>
    <EnterpriseForm />
  </div>;
}
