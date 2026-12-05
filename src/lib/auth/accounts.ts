import { randomUUID } from "node:crypto";
import type { Prisma, Role, UserStatus } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";

export const email = z.string().trim().max(254).email().toLowerCase();
export const name = z.string().trim().min(1).max(80);
export const password = z.string().min(12).max(128);
export const initialPassword = password.min(16);

export function createManagedUser(tx: Prisma.TransactionClient, input: {
  name: string; email: string; passwordHash: string; role: Role; status: UserStatus; isDemo?: boolean;
}) {
  const { passwordHash, ...data } = input;
  const id = randomUUID();
  return tx.user.create({
    data: {
      ...data, id,
      accounts: { create: { providerId: "credential", accountId: id, password: passwordHash } },
    },
    select: { id: true, role: true, status: true },
  });
}

export async function bootstrapAdmin(input: { email: string; name: string; password: string }) {
  const account = z.object({ email, name, password: initialPassword }).parse(input);
  const passwordHash = await hashPassword(account.password);
  return db.$transaction(async (tx) => {
    if (await tx.user.count({ where: { role: "ADMIN" } })) throw new HttpError(409, "管理员已初始化");
    await tx.adminBootstrap.create({ data: { id: "first-admin" } });
    const admin = await createManagedUser(tx, { name: account.name, email: account.email, passwordHash, role: "ADMIN", status: "ACTIVE" });
    await tx.auditLog.create({ data: {
      actorId: admin.id, action: "BOOTSTRAP", entity: "users", entityId: admin.id, change: { role: "ADMIN" },
    } });
    return admin.id;
  }, { isolationLevel: "Serializable" });
}
