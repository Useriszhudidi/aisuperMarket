import "server-only";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { readPublicCatalog } from "@/server/catalog/public";

export async function getCatalog(query: { slug?: string; take?: number } = {}) {
  await connection();
  return readPublicCatalog(db, process.env.NODE_ENV !== "production", query);
}
