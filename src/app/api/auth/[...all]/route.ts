import { isIP } from "node:net";
import { z } from "zod";
import { authConfig } from "@/lib/auth/config";
import { auth } from "@/lib/auth/core";
import { email, name, password } from "@/lib/auth/accounts";
import { assertOrigin, HttpError, readJson } from "@/lib/http";

const login = z.object({ email, password });
const signup = login.extend({ name });

const messages: Record<string, string> = {
  "sign-in/email": "登录未完成，请检查邮箱和密码。",
  "sign-up/email": "注册未完成，请检查填写内容或尝试登录。",
  "sign-out": "退出未完成，请重试。",
};

export async function POST(request: Request, context: { params: Promise<{ all: string[] }> }) {
  try {
    const path = (await context.params).all.join("/");
    if (!Object.hasOwn(messages, path)) return Response.json({ error: "功能暂未开放" }, { status: 404 });
    assertOrigin(request, authConfig.origin);
    if (path === "sign-up/email" && !authConfig.registrationOpen) {
      return Response.json({ error: "正式注册暂未开放，邮箱验证渠道待配置。" }, { status: 503 });
    }
    let body = {};
    if (path !== "sign-out") {
      const parsed = (path === "sign-in/email" ? login : signup).safeParse(await readJson(request, 4096));
      if (!parsed.success) throw new HttpError(400, "请检查表单内容，密码需为 12–128 个字符。");
      body = parsed.data;
    }

    const forwarded = new Headers(request.headers);
    const address = authConfig.proxyHeader ? request.headers.get(authConfig.proxyHeader) : null;
    forwarded.set("x-market-rate-ip", address && isIP(address) ? address : "127.0.0.1");
    forwarded.set("content-type", "application/json");
    forwarded.delete("content-length");
    const response = await auth.handler(new Request(`${authConfig.origin}/api/auth/${path}`, {
      method: "POST", headers: forwarded, body: JSON.stringify(body),
    }));

    const headers = new Headers({ "Cache-Control": "no-store" });
    for (const cookie of response.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
    const retry = response.headers.get("retry-after") ?? response.headers.get("x-retry-after");
    if (retry) headers.set("Retry-After", retry);
    const status = response.status;
    const error = status === 429 ? "操作过于频繁，请稍后重试。" : messages[path];
    return Response.json(response.ok ? { ok: true } : { error }, { status, headers });
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "账号服务暂时不可用。" }, { status: 503 });
  }
}
