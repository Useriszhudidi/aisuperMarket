import { randomBytes } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { openSealed, seal } from "../../src/server/fulfillment/crypto";

afterEach(() => vi.unstubAllEnvs());

it("supports key rotation and rejects changed ciphertext or another delivery context", () => {
  const keys = { first: randomBytes(32).toString("hex"), second: randomBytes(32).toString("hex") };
  vi.stubEnv("FULFILLMENT_KEYS", JSON.stringify(keys));
  vi.stubEnv("FULFILLMENT_ACTIVE_KEY", "first");
  const scope = "delivery:test-order:test-version";
  const code = "DEMO-ONLY-ENCRYPTED-CODE";
  const first = seal(code, scope);
  vi.stubEnv("FULFILLMENT_ACTIVE_KEY", "second");
  const second = seal(code, scope);
  expect(first.startsWith("first.")).toBe(true);
  expect(second.startsWith("second.")).toBe(true);
  expect(openSealed(first, scope)).toBe(code);
  expect(openSealed(second, scope)).toBe(code);
  expect(() => openSealed(first, "delivery:other-order:test-version")).toThrow("受保护资料暂不可用");
  const parts = second.split(".");
  parts[3] = (parts[3][0] === "A" ? "B" : "A") + parts[3].slice(1);
  expect(() => openSealed(parts.join("."), scope)).toThrow("受保护资料暂不可用");
  vi.stubEnv("FULFILLMENT_KEYS", JSON.stringify({ second: keys.second }));
  expect(() => openSealed(first, scope)).toThrow("受保护资料暂不可用");
});
