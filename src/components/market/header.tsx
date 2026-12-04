"use client";

import Link from "next/link";
import { Suspense } from "react";
import { usePathname } from "next/navigation";
import { MarketDialog } from "./dialog";
import { Icon } from "./icon";
import { Search } from "./ui";

const navigation = [
  { href: "/market", label: "全部商品" },
  { href: "/request", label: "AI 需求导购" },
  { href: "/enterprise", label: "企业定制" },
];

export function Brand() {
  return <Link href="/" className="brand" aria-label="AI 超市首页">
    <span className="brand-mark"><Icon name="grid" size={19} /></span><span>AI 超市</span>
  </Link>;
}

function AccountActions() {
  return <>
    <MarketDialog title="我的订单暂未开放" triggerClass="header-action" trigger={<><Icon name="bag" size={18} />订单</>}>
      <p>订单查询将在交易系统开通后提供。</p>
    </MarketDialog>
    <MarketDialog title="登录暂未开放" triggerClass="header-action login-action" trigger={<><Icon name="user" size={18} />登录</>}>
      <p>当前可直接浏览商品和体验 AI 需求导购。</p>
    </MarketDialog>
  </>;
}

function NavigationLinks({ pathname }: { pathname?: string }) {
  return navigation.map(({ href, label }) => <Link href={href} key={href}
    aria-current={pathname === href ? "page" : undefined}
    onClick={(event) => event.currentTarget.closest("dialog")?.close()}>{label}</Link>);
}

function ActiveNavigationLinks() {
  return <NavigationLinks pathname={usePathname()} />;
}

function SiteNavigation() {
  return <Suspense fallback={<NavigationLinks />}><ActiveNavigationLinks /></Suspense>;
}

export function Header() {
  return <header className="site-header">
    <div className="wrap header-inner">
      <a href="#main-content" className="skip-link">跳到主要内容</a>
      <Brand />
      <nav className="desktop-nav" aria-label="主导航"><SiteNavigation /></nav>
      <div className="header-search"><Search id="global-search" /></div>
      <div className="desktop-actions"><AccountActions /></div>
      <div className="mobile-menu">
        <MarketDialog title="商城导航" drawer triggerClass="icon-button menu-button"
          trigger={<><Icon name="menu" /><span className="sr-only">打开菜单</span></>}>
          <nav className="mobile-nav" aria-label="移动端主导航"><SiteNavigation /><AccountActions /></nav>
        </MarketDialog>
      </div>
    </div>
  </header>;
}
