import { authConfig } from "@/lib/auth/config";
import { canManageCatalog, canManageUsers } from "@/lib/auth/permissions";
import { getViewer } from "@/lib/auth/viewer";
import { assertOrigin, HttpError, readJson } from "@/lib/http";
import { isResource } from "@/server/admin/validation";
import { writeAdmin } from "@/server/admin/write";

export async function POST(request: Request, context: { params: Promise<{ resource: string }> }) {
  try {
    const { resource } = await context.params;
    if (!isResource(resource)) throw new HttpError(404, "管理模块不存在");
    assertOrigin(request, authConfig.origin);
    const viewer = await getViewer(request.headers);
    if (!viewer) throw new HttpError(401, "请先登录");
    const allowed = resource === "users" ? canManageUsers(viewer.role) : canManageCatalog(viewer.role);
    if (!allowed) throw new HttpError(403, "权限不足");
    const result = await writeAdmin(viewer.id, resource, await readJson(request, 36 * 1024));
    return Response.json(result, { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "暂时无法保存，请稍后重试。" }, { status: 503 });
  }
}
