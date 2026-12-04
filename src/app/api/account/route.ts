import { getViewer } from "@/lib/auth/viewer";

export async function GET(request: Request) {
  const viewer = await getViewer(request.headers);
  const headers = { "Cache-Control": "private, no-store" };
  return viewer
    ? Response.json({ account: viewer }, { headers })
    : Response.json({ error: "请先登录" }, { status: 401, headers });
}
