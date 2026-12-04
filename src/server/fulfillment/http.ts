import type { Role } from "@prisma/client";
import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { authConfig } from "@/lib/auth/config";
import { getViewer } from "@/lib/auth/viewer";
import { assertOrigin, HttpError, readJson } from "@/lib/http";
import { orderReference } from "@/lib/orders/validation";
import { canOperateFulfillment } from "./transaction";

export const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
export type FulfillmentRoute = { params: Promise<{ id: string; operation: string }> };

export async function fulfillmentRequest(request: Request, context: FulfillmentRoute,
  perform: (actorId: string, orderId: string, operation: string) => Promise<Response>, staff: boolean | ((role: Role, id: string, operation: string) => boolean) = false,
) {
  try {
    assertOrigin(request, authConfig.origin);
    const viewer = await getViewer(request.headers);
    if (!viewer) throw new HttpError(401, "请先登录。");
    const { id, operation } = await context.params;
    if (typeof staff === "function" ? !staff(viewer.role, viewer.id, operation) : staff && !canOperateFulfillment(viewer.role)) {
      throw new HttpError(403, "无权执行此操作。");
    }
    if (!orderReference.safeParse(id).success) throw new HttpError(404, "订单不存在。");
    return await perform(viewer.id, id, operation);
  } catch (error) {
    const conflict = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
    return privateJson({ error: error instanceof HttpError ? error.message
      : conflict ? "该流水或操作已登记，请核对原记录。" : "操作结果暂不可确认，请查询订单状态。" },
    error instanceof HttpError ? error.status : conflict ? 409 : 503);
  }
}

export function privateJson(data: unknown, status = 200) { return Response.json(data, { status, headers: privateHeaders }); }

export async function fulfillmentInput<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await readJson(request, 72_000));
  if (!parsed.success) throw new HttpError(400, "请核对所填字段与操作要求。");
  return parsed.data;
}
