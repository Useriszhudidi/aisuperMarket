import { getViewer } from "@/lib/auth/viewer";
import { personalDemandInput } from "@/lib/guide/contract";
import { HttpError } from "@/lib/http";
import { submitPersonalDemand } from "@/server/guide/demand";
import { guideError, guideResponse, readGuideInput } from "@/server/guide/http";
import { limitGuide } from "@/server/guide/quota";

export async function POST(request: Request) {
  try {
    const input = await readGuideInput(request, personalDemandInput);
    const viewer = await getViewer(request.headers);
    if (!viewer) throw new HttpError(401, "登录后可提交个人定制需求。");
    await limitGuide(request.headers, viewer.id, "demand");
    return guideResponse(await submitPersonalDemand(viewer.id, input));
  } catch (error) { return guideError(error); }
}
