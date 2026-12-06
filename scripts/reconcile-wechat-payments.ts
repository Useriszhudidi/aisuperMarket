import "dotenv/config";
import { db } from "@/lib/db";
import { businessDate } from "@/lib/reporting/period";
import { billKinds } from "@/server/payments/wechat/bill-format";
import { reconcileWeChatCommand } from "@/server/payments/wechat/reconciliation";

try {
  const review = process.argv.includes("--review");
  const args = process.argv.slice(2).filter((arg) => arg !== "--" && arg !== "--review");
  const date = args[0] ?? businessDate(new Date(Date.now() - 86_400_000));
  const kind = billKinds.find((value) => value === (args[1] ?? "TRADE"));
  if (!kind || args.length > 2) throw new Error();
  const pending = await reconcileWeChatCommand(date, kind, undefined, review);
  console.info(pending === null ? "账单核查已有租约。" : `账单核查完成，${pending} 笔差异待处理。`);
} catch {
  process.exitCode = 1;
  console.error("账单暂不可核查。请查看财务核查页面、生成时间及账户权限。");
} finally { await db.$disconnect(); }
