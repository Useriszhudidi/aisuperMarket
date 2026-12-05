"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import { Icon } from "@/components/market/icon";

export type NavGroup = { label: string; items: { href: string; label: string }[] };

function Menu({ groups, onNavigate }: { groups: NavGroup[]; onNavigate?: () => void }) {
  const pathname = usePathname();
  const active = groups.flatMap(({ items }) => items.map(({ href }) => href)).filter((href) =>
    pathname === href || (href !== "/admin" && pathname.startsWith(href + "/"))).sort((a, b) => b.length - a.length)[0];
  return <nav aria-label="后台导航">
    {groups.map(({ label, items }) => <details key={label} open>
      <summary>{label}</summary>
      {items.map(({ href, label }) => <Link key={href} href={href} onClick={onNavigate}
        aria-current={active === href ? "page" : undefined}>{label}</Link>)}
    </details>)}
  </nav>;
}

export function AdminDesktopNavigation({ groups }: { groups: NavGroup[] }) {
  return <aside className="admin-sidebar admin-desktop-nav"><Menu groups={groups} /></aside>;
}

export function AdminMobileNavigation({ groups }: { groups: NavGroup[] }) {
  const drawer = useRef<HTMLDialogElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  return <div className="admin-mobile-nav">
    <button className="button button-secondary" type="button" aria-haspopup="dialog" aria-controls="admin-drawer"
      ref={openButton} onClick={() => drawer.current?.showModal()}>菜单</button>
    <dialog ref={drawer} id="admin-drawer" className="admin-sidebar admin-drawer" aria-labelledby="admin-drawer-title"
      onClose={() => openButton.current?.focus()}>
      <div className="admin-drawer-title"><h2 id="admin-drawer-title">运营导航</h2>
        <button type="button" className="button button-secondary" onClick={() => drawer.current?.close()}>
          <Icon name="close" size={17} />关闭
        </button>
      </div>
      <Menu groups={groups} onNavigate={() => drawer.current?.close()} />
    </dialog>
  </div>;
}
