import Link from "next/link";
import { Icon } from "./icon";

export function pageNumber(value: string | string[] | undefined) {
  const page = typeof value === "string" && /^\d{1,7}$/.test(value) ? Number(value) : 1;
  return Math.max(1, page);
}

export function Pagination({ page, pages, href }: { page: number; pages: number; href: (target: number) => string }) {
  if (pages <= 1) return null;
  return <nav className="resource-pagination" aria-label="分页">
    {page > 1 && <Link className="button button-secondary" href={href(page - 1)}>上一页</Link>}
    <span>第 {page} / {pages} 页</span>
    {page < pages && <Link className="button button-secondary" href={href(page + 1)}>下一页<Icon name="chevron" size={15} /></Link>}
  </nav>;
}
