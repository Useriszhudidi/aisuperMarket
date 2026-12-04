export class HttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export function assertOrigin(request: Request, origin: string) {
  if (request.headers.get("origin") !== origin) throw new HttpError(403, "请求来源无效");
}

export async function readText(request: Request, limit: number): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "缺少请求内容");
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let size = 0;
  let text = "";
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      size += chunk.value.length;
      if (size > limit) {
        await reader.cancel();
        throw new HttpError(413, "请求内容过长");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "请求内容无效");
  } finally {
    reader.releaseLock();
  }
}

export async function readJson(request: Request, limit: number): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    throw new HttpError(415, "需要 JSON 请求");
  }
  const text = await readText(request, limit);
  try { return JSON.parse(text); } catch { throw new HttpError(400, "请求内容无效"); }
}
