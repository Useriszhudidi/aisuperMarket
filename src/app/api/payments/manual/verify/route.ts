import { authConfig } from "@/lib/auth/config";
import { getViewer } from "@/lib/auth/viewer";
import { HttpError, assertOrigin, readJson } from "@/lib/http";
import { canVerifyManual, manualChannel } from "@/server/payments/config";
import { verifyMerchantStatement } from "@/server/payments/settlement";
import { manualInput } from "@/server/payments/validation";

export async function POST(request: Request) {
  try {
    if (!manualChannel) throw new HttpError(404, "人工核验通道尚未配置。");
    assertOrigin(request, authConfig.origin);
    const viewer = await getViewer(request.headers);
    if (!viewer) throw new HttpError(401, "请先登录。");
    if (!canVerifyManual(viewer.role, viewer.id)) throw new HttpError(403, "无权核验正式商户流水。");
    const result = manualInput.safeParse(await readJson(request, 4096));
    if (!result.success) throw new HttpError(400, "请核对流水、正式账单引用、金额和时间。");
    return Response.json(await verifyMerchantStatement(viewer.id, result.data));
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "核验结果暂不能确认，请按原流水查询。" }, { status: 503 });
  }
}
