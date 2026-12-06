import Link from "next/link";
import type { ReactNode } from "react";
import { formatYuan } from "@/lib/catalog/format";
import type { Price as SkuPrice } from "@/lib/catalog/types";
import { Icon, type IconName } from "./icon";

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link className="text-link" href={href}>{children}<Icon name="arrow" size={17} /></Link>;
}

export function Search({ id, name = "q", label, defaultValue = "", extra, action = "/market", placeholder = "搜索商品、场景或关键词" }: { id: string; name?: string; label?: string; defaultValue?: string; extra?: ReactNode; action?: string; placeholder?: string }) {
  const controlLabel = label ?? (id === "payment-search" ? "搜索支付记录" : id === "procurement-search" ? "搜索采购任务" : id === "order-search" ? "搜索订单" : id === "admin-search" ? "搜索记录" : "搜索商品");
  return (
    <form className="search-box" action={action} role="search" aria-label={id === "admin-search" ? "搜索管理记录" : id === "catalog-search" ? "搜索当前目录" : id === "global-search" ? "全站商品搜索" : controlLabel}>
      <label className="sr-only" htmlFor={id}>{controlLabel}</label>
      <Icon name="search" size={19} />
      <input type="search" id={id} name={name} placeholder={placeholder} maxLength={100} defaultValue={defaultValue} />
      {extra}
      <button type="submit" className="search-submit">搜索</button>
    </form>
  );
}

export function Price({ price, from = false }: { price?: SkuPrice; from?: boolean }) {
  if (price?.mode !== "fixed") return <span className="price quote">需报价</span>;

  return <span className="price"><span className="amount"><span className="currency">¥</span>{formatYuan(price.cents)}</span>
    <span className="billing"> / {price.billing}{from ? "起" : ""}</span></span>;
}

export function PreviewNote({ children = "开发样例 · 商品和价格仅用于界面预览" }: { children?: ReactNode }) {
  return <p className="preview-note"><Icon name="info" size={15} />{children}</p>;
}

export function StatePanel({ icon = "search", title, description, action, kind = "empty", heading: Heading = "h2" }: {
  icon?: IconName; title: string; description: string; action?: ReactNode; kind?: "empty" | "error"; heading?: "h1" | "h2";
}) {
  return <section className={`state-panel ${kind === "error" ? "state-error" : ""}`} role={kind === "error" ? "alert" : undefined}>
    <span className="state-icon"><Icon name={icon} size={25} /></span>
    <Heading>{title}</Heading><p>{description}</p>{action}
  </section>;
}

export function CatalogLoading({ detail = false }: { detail?: boolean }) {
  return <div className="wrap page-space" role="status" aria-busy="true">
    <span className="sr-only">正在加载商品</span>
    <div className="skeleton-line" aria-hidden="true" />
    <div className={detail ? "skeleton-detail" : "product-grid"} aria-hidden="true">
      {Array.from({ length: detail ? 2 : 4 }, (_, index) => <div className="skeleton-card" key={index}><span /><span /><span /></div>)}
    </div>
  </div>;
}
