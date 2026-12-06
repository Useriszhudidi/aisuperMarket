"use client";

import Link from "next/link";
import { Suspense, type ReactNode } from "react";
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

export function AccountLink({ signedIn = false }: { signedIn?: boolean }) {
  return <Link href={signedIn ? "/account" : "/login"} className="header-action login-action"
    onClick={(event) => event.currentTarget.closest("dialog")?.close()}>
    <Icon name="user" size={18} />{signedIn ? "个人中心" : "登录"}
  </Link>;
}

function AccountActions({ accountLink }: { accountLink: ReactNode }) {
  return <>
    <Link href="/account/orders" className="header-action" onClick={(event) => event.currentTarget.closest("dialog")?.close()}>
      <Icon name="bag" size={18} />订单
    </Link>
    {accountLink}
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

export function Header({ accountLink }: { accountLink: ReactNode }) {
  return <header className="site-header">
    <div className="wrap header-inner">
      <a href="#main-content" className="skip-link">跳到主要内容</a>
      <Brand />
      <nav className="desktop-nav" aria-label="主导航"><SiteNavigation /></nav>
      <div className="header-search"><Search id="global-search" placeholder="搜索全站商品" /></div>
      <div className="desktop-actions"><AccountActions accountLink={accountLink} /></div>
      <div className="mobile-menu">
        <MarketDialog title="商城导航" drawer triggerClass="icon-button menu-button"
          trigger={<><Icon name="menu" /><span className="sr-only">打开菜单</span></>}>
          <nav className="mobile-nav" aria-label="移动端主导航"><SiteNavigation /><AccountActions accountLink={accountLink} /></nav>
        </MarketDialog>
      </div>
    </div>
  </header>;
}
