import { Suspense } from "react";
import { notFound } from "next/navigation";
import { EditForm } from "@/components/admin/edit-form";
import { EditorFields } from "@/components/admin/fields";
import { AdminShell } from "@/components/admin/shell";
import { CatalogLoading, StatePanel, TextLink } from "@/components/market/ui";
import { canManageCatalog, canManageUsers } from "@/lib/auth/permissions";
import { requireStaff } from "@/lib/auth/viewer";
import { editAdmin, editorOptions, titles } from "@/server/admin/read";
import { isResource } from "@/server/admin/validation";

type Props = { params: Promise<{ resource: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Editor(props: Props) {
  const [{ resource }, query] = await Promise.all([props.params, props.searchParams]);
  if (!isResource(resource)) notFound();
  const viewer = await requireStaff(resource === "users" ? canManageUsers : canManageCatalog);
  const id = typeof query.id === "string" && query.id.length <= 100 ? query.id : undefined;
  const [row, selections] = await Promise.all([editAdmin(resource, id), editorOptions(resource, id)]);
  if (id && !row) notFound();
  const title = `${row ? "编辑" : "新增"}${titles[resource].replace("管理", "")}`;
  const defaults = {
    productId: typeof query.productId === "string" ? query.productId.slice(0, 100) : "",
    skuId: typeof query.skuId === "string" ? query.skuId.slice(0, 100) : "",
  };
  const locked = row?.status === "ARCHIVED" || (resource === "users" && row?.id === viewer.id);

  return <AdminShell title={title} role={viewer.role} current={resource}>
    {locked ? <StatePanel title="此记录不可编辑" description="归档记录与管理员自己的账号不可在此编辑。"
      action={<TextLink href={`/admin/${resource}`}>返回列表</TextLink>} /> :
      <EditForm resource={resource} id={row?.id} revision={row?.updatedAt.toISOString()}>
        {resource === "products" && !row && <p className="field-hint">先保存草稿，再添加上架规格，最后为商品选择已启用状态。</p>}
        <EditorFields resource={resource} row={row} selections={selections} defaults={defaults} />
      </EditForm>}
  </AdminShell>;
}

export default function EditorPage(props: Props) {
  return <Suspense fallback={<CatalogLoading />}><Editor {...props} /></Suspense>;
}
