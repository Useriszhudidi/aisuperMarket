import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { HttpError } from "@/lib/http";

const versionPattern = /^[A-Za-z0-9_-]{1,24}$/;

function keyFor(version: string) {
  try {
    const keyrings: unknown = JSON.parse(process.env.FULFILLMENT_KEYS ?? "{}");
    if (!versionPattern.test(version) || typeof keyrings !== "object" || !keyrings || !Object.hasOwn(keyrings, version)) throw new Error();
    const key = (keyrings as Record<string, unknown>)[version];
    if (typeof key !== "string" || !/^[a-fA-F0-9]{64}$/.test(key)) throw new Error();
    return Buffer.from(key, "hex");
  } catch { throw new HttpError(503, "受保护资料暂不可用。"); }
}

const associated = (scope: string, version: string) => Buffer.from(`ai-market.fulfillment.v1:${version}:${scope}`);

export function seal(value: string, scope: string) {
  const version = process.env.FULFILLMENT_ACTIVE_KEY ?? "";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(version), iv);
  cipher.setAAD(associated(scope, version));
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [version, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function openSealed(sealed: string, scope: string) {
  try {
    const [version, iv, tag, body, extra] = sealed.split(".");
    if (!version || !iv || !tag || !body || extra) throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", keyFor(version), Buffer.from(iv, "base64url"), { authTagLength: 16 });
    decipher.setAAD(associated(scope, version));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
  } catch { throw new HttpError(503, "受保护资料暂不可用。"); }
}
