import "dotenv/config";
import { readFileSync } from "node:fs";
import { bootstrapAdmin } from "../src/lib/auth/accounts";
import { db } from "../src/lib/db";

try {
  if (process.stdin.isTTY) throw new Error("通过标准输入提供管理员初始密码");
  await bootstrapAdmin({
    email: process.env.AUTH_BOOTSTRAP_EMAIL ?? "",
    name: process.env.AUTH_BOOTSTRAP_NAME || "平台管理员",
    password: readFileSync(0, "utf-8").replace(/\r?\n$/, ""),
  });
  console.info("初始管理员已创建。");
} catch {
  console.error("管理员初始化未完成。请检查数据库、账号格式、至少 16 位的初始密码和一次性初始化状态。");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
