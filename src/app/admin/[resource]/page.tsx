import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/admin/shell";
import { Pagination } from "@/components/market/pagination";
import { CatalogLoading, Search, StatePanel } from "@/components/market/ui";
import { canManageCatalog, canManageUsers } from "@/lib/auth/permissions";
import { requireStaff } from "@/lib/auth/viewer";
import { listAdmin, statusLabels, statusOptions, titles } from "@/server/admin/read";
import { isResource } from "@/server/admin/validation";

type Props = { params: Promise<{ resource: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const date = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short" });

async function ResourceContent(props: Props) {
  const [{ resource }, query] = await Promise.all([props.params, props.searchParams]);
  if (!isResource(resource)) notFound();
  const viewer = await requireStaff(resource === "users" ? canManageUsers : canManageCatalog);
  const list = await listAdmin(resource, query);
  const base = `/admin/${resource}`;
  const link = (target: number) => {
    const params = new URLSearchParams();
    for (const key of ["q", "status", "productId", "skuId"]) if (typeof query[key] === "string" && query[key]) params.set(key, query[key]);
    if (target > 1) params.set("page", String(target));
    return params.size ? `${base}?${params}` : base;
  };
  const contextKey = resource === "skus" ? "productId" : resource === "offers" ? "skuId" : "";
  const contextId = contextKey && typeof query[contextKey] === "string" ? query[contextKey] : null;

  return <AdminShell role={viewer.role} current={resource} title={titles[resource]}>
    <div className="admin-toolbar">
      <Search id="admin-search" action={base} defaultValue={list.q} placeholder="按名称或标识搜索"
        extra={<>
          {contextId && <input type="hidden" name={contextKey} value={contextId} />}
          <select className="admin-status-filter" name="status" defaultValue={list.status} aria-label="状态筛选">
            <option value="">全部状态</option>
            {statusOptions(resource).map((status) => <option value={status} key={status}>{statusLabels[status]}</option>)}
          </select>
        </>} />
      <Link className="button button-primary"
        href={contextId ? `${base}/edit?${contextKey}=${encodeURIComponent(contextId)}` : `${base}/edit`}>新增</Link>
    </div>
    {contextId && <Link className="text-link" href={base}>查看全部记录</Link>}
    <p className="admin-count">共 {list.total} 条记录</p>
    {list.rows.length ? <div className="admin-table-scroll" role="region" aria-label={titles[resource]} tabIndex={0}>
      <table className="admin-table">
        <thead><tr><th scope="col">名称 / 标识</th><th scope="col">关联信息</th><th scope="col">状态</th><th scope="col">更新于</th><th scope="col">操作</th></tr></thead>
        <tbody>{list.rows.map((row) => <tr key={row.id}>
          <th scope="row">{row.name}<small>{row.code}</small></th>
          <td>{row.context}</td><td><span className="admin-state" data-state={row.status}>{statusLabels[row.status]}</span></td>
          <td>{date.format(row.updatedAt)}</td>
          <td><div className="admin-row-actions">
            {row.status === "ARCHIVED" ? <span>已归档</span> :
              <Link href={`${base}/edit?id=${row.id}`} aria-label={`编辑 ${row.name}`}>编辑</Link>}
            {resource === "products" && <Link href={`/admin/skus?productId=${row.id}`}>规格</Link>}
            {resource === "skus" && <Link href={`/admin/offers?skuId=${row.id}`}>供货</Link>}
          </div></td>
        </tr>)}</tbody>
      </table>
    </div> : <StatePanel title="没有符合条件的记录" description="调整搜索条件，或新增一条记录。" />}
    <Pagination page={list.page} pages={list.pages} href={link} />
  </AdminShell>;
}

export default function ResourcePage(props: Props) {
  return <Suspense fallback={<CatalogLoading />}><ResourceContent {...props} /></Suspense>;
}
