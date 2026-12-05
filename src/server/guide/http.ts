import { authConfig } from "@/lib/auth/config";
import { assertOrigin, HttpError, readJson } from "@/lib/http";
import type { z } from "zod";

export async function readGuideInput<T extends z.ZodType>(request: Request, schema: T) {
  assertOrigin(request, authConfig.origin);
  const value = schema.safeParse(await readJson(request, 4096));
  if (!value.success) throw new HttpError(400, "请检查需求字数及预算格式。");
  return value.data as z.infer<T>;
}

export function guideResponse(data: unknown, status = 200) {
  return Response.json(data, { status, headers: {
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", ...(status === 429 ? { "Retry-After": "60" } : {}),
  } });
}

export function guideError(error: unknown) {
  return error instanceof HttpError ? guideResponse({ error: error.message }, error.status)
    : guideResponse({ error: "导购服务暂时不可用，请重试或浏览商品目录。" }, 503);
}
