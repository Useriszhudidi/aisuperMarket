import "server-only";
import type { Catalog } from "./types";

// Stage 02 development adapter. Production exposes an empty catalog until the real source is connected.
export async function getCatalog(): Promise<Catalog> {
  if (process.env.NODE_ENV === "development") {
    const { fixtures } = await import("./fixtures");
    return { preview: true, products: fixtures };
  }

  return { preview: false, products: [] };
}
