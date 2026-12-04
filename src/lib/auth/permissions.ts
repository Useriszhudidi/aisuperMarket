import type { Role } from "@prisma/client";

export const roles = ["CUSTOMER", "OPS", "FINANCE", "ADMIN"] as const satisfies readonly Role[];
export const roleLabels: Record<Role, string> = { CUSTOMER: "客户", OPS: "运营", FINANCE: "财务", ADMIN: "管理员" };
export const canReadAdmin = (role: Role) => role !== "CUSTOMER";
export const canManageCatalog = (role: Role) => role === "OPS" || role === "ADMIN";
export const canManageUsers = (role: Role) => role === "ADMIN";
