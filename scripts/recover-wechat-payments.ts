import "dotenv/config";
import { db } from "@/lib/db";
import { recoverWeChatPayments } from "@/server/payments/wechat/lifecycle";

try {
  const selected = await recoverWeChatPayments(process.argv.includes("--review"));
  console.info(`微信支付核验批次已运行，选中 ${selected} 笔渠道订单。`);
} catch {
  process.exitCode = 1;
  console.error("微信支付核验批次未完成。请检查原商户配置及数据库可用性。");
} finally {
  await db.$disconnect();
}
