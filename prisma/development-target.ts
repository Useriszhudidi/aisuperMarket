const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function localDatabase(value: string | undefined, name: RegExp) {
  if (!value) throw new Error("请配置独立的本地 PostgreSQL 数据库连接");
  const url = new URL(value);
  if (!(url.protocol === "postgresql:" || url.protocol === "postgres:") ||
      !localHosts.has(url.hostname) || !name.test(url.pathname.slice(1)) ||
      [...url.searchParams].some(([key, value]) => key !== "schema" || value !== "public")) {
    throw new Error("数据库连接必须指向指定命名的本地隔离库");
  }
  return value;
}
