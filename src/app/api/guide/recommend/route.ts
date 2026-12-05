import { getViewer } from "@/lib/auth/viewer";
import { getCatalog } from "@/lib/catalog/source";
import { guideInput } from "@/lib/guide/contract";
import { guideError, guideResponse, readGuideInput } from "@/server/guide/http";
import { configuredProvider } from "@/server/guide/model";
import { limitGuide, reserveModel } from "@/server/guide/quota";
import { recommend } from "@/server/guide/recommend";

export async function POST(request: Request) {
  try {
    const input = await readGuideInput(request, guideInput);
    const viewer = await getViewer(request.headers);
    await limitGuide(request.headers, viewer?.id);
    return guideResponse(await recommend(input, getCatalog, viewer ? {
      provider: configuredProvider(),
      reserve: () => reserveModel(viewer.id),
    } : {}));
  } catch (error) { return guideError(error); }
}
