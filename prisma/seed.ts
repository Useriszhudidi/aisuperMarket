import { env } from "@/lib/env";

if (env.NODE_ENV === "production") throw new Error("禁止在生产环境运行开发 seed");
console.info("当前阶段没有需要写入的种子数据。");
