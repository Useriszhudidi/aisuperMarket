export async function validateEnvironment() {
  try {
    await import("@/lib/env");
  } catch (error) {
    if (process.env.NODE_ENV !== "production") throw error;
    // Next can leave its listener running after a preparation error.
    console.error(error instanceof Error ? error.message : "生产环境配置无效。");
    process.exit(1);
  }
}
