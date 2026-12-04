import { Prisma } from "@prisma/client";

export async function lockOrder(tx: Prisma.TransactionClient, id: string, buyerId?: string) {
  const scope = buyerId === undefined ? Prisma.empty : Prisma.sql`AND "buyerId" = ${buyerId}`;
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Order" WHERE id = ${id} ${scope} FOR UPDATE`;
  return rows.length === 1;
}
