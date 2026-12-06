import "dotenv/config";
import { db } from "@/lib/db";
import { recoverWeChatRefunds } from "@/server/aftercare/refunds";
import { weChatConfig } from "@/server/payments/wechat/config";
import { runWeChatJob, weChatJobKey } from "@/server/payments/wechat/jobs";
import { WeChatPayProvider } from "@/server/payments/wechat/provider";

try {
  if (!weChatConfig) throw new Error();
  const provider = new WeChatPayProvider(weChatConfig);
  const pending = await runWeChatJob(weChatJobKey(provider, "refund"), () => recoverWeChatRefunds(provider));
  console.info(pending === null ? "退款恢复批次已有租约。" : `退款恢复结束，${pending} 笔待核查。`);
} catch {
  process.exitCode = 1;
  console.error("微信退款恢复未完成，请检查原商户配置和核查队列。");
} finally { await db.$disconnect(); }
