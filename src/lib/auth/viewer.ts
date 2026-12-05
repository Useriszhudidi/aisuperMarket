import type { Role } from "@prisma/client";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { auth } from "./core";
import { canReadAdmin } from "./permissions";

export async function getViewer(requestHeaders: Headers) {
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session?.user.id) return null;
  return db.user.findUnique({
    where: { id: session.user.id, status: "ACTIVE", ...(process.env.NODE_ENV === "production" ? { isDemo: false } : {}) },
    select: { id: true, name: true, email: true, emailVerified: true, role: true, createdAt: true },
  });
}

export const getPageViewer = cache(async () => getViewer(await headers()));

export async function requireViewer() {
  return await getPageViewer() ?? redirect("/login");
}

export async function requireStaff(isAllowed: (role: Role) => boolean = canReadAdmin) {
  const viewer = await requireViewer();
  if (!isAllowed(viewer.role)) redirect(viewer.role === "FINANCE" ? "/admin" : "/account");
  return viewer;
}
