# AI 超市

当前完成阶段 01：Next.js 单体应用、PostgreSQL/Prisma 基础、环境校验、健康检查、单元测试和 CI；尚未开发商品、账号或交易功能。

## 本地启动

要求 Node.js 22.18+、pnpm 10+、Docker Compose 和 Git。

```bash
cp .env.example .env
pnpm install --frozen-lockfile
docker compose up -d postgres
pnpm db:generate
pnpm db:migrate
pnpm dev
```

访问 `http://localhost:3000`。数据库可用时 `/api/health` 返回 `{"status":"ok"}`；连接失败时返回通用 503，不泄露数据库细节。

## 验证

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:integration
```

`db:seed` 仅限开发/测试。生产必须配置 `DATABASE_URL`；支付与 AI 默认关闭，生产禁止 mock 支付。CI 当前运行静态检查、单元测试和构建，真实数据库集成测试与 E2E 在后续业务阶段启用。

## 开发指令包

这是规格和阶段任务，不是已开发好的应用。解压后，将本目录内容作为 Git 私有项目根目录（若已有代码，先备份并合并，不覆盖已有 AGENTS.md）。用 Codex 打开项目根目录。先阅读本 README，无须把全文贴进对话。任务文件只按当前阶段加载。

## 使用方式
1. 在 Codex 桌面端打开此文件夹；或在终端 `cd` 进入后使用 `codex`。若无 Git 仓库则 `git init`。可通过 GitHub 网页创建空私有仓库，等确认后再绑定 remote，不把真实密钥提交。安装 Node（22+ 且仍受支持）、pnpm、Docker、Git；具体版本由 01 核验。
2. 每次只发送一个阶段的短指令，见下表。一个阶段完成、测试通过、检查页面后，再开始下一阶段；若失败先修复当前阶段。建议大阶段新开会话，或在支持的 CLI 使用 `/compact` 前写 STATUS，避免反复粘贴产品文档。小修用较低推理档，常规中档，资金并发/鉴权/上线审查用高档（按客户端可用选项）。不承诺固定 token 节省比例。
3. 在 02 前，可选安装已审查的视觉 skill；在 09 前安装审查 skill。第三方 skill 是代码/指令供应链，先查看 README、SKILL.md、脚本、许可证，确认没有可疑网络/外传/权限操作；固定实际审核的版本/commit，不自动升级。不允许 skill 覆盖业务规则。安装后重启 Codex 会话。无需一次装全部，网络受限则使用 DESIGN.md。以下是仓库级安装示例（先在安全环境执行，CLI 如有变化看 --help）：

```bash
npx skills add https://github.com/Leonxlnx/taste-skill --skill design-taste-frontend -a codex
npx skills add https://github.com/jakubkrehel/skills --skill better-interface -a codex
```

第一条在 02 前，第二条在 09 前；不要同阶段同时调用。审查截图用 Playwright，已有 skill 的浏览器工具可复用，避免双套重复测试。官方仓库： https://github.com/Leonxlnx/taste-skill 和 https://github.com/jakubkrehel/skills 。Codex 上下文指导： https://developers.openai.com/blog/rethinking-skills-and-prompts-for-gpt-6-astra 、 https://developers.openai.com/cookbook/examples/gpt-5/codex_prompting_guide 。安装工具： https://github.com/vercel-labs/skills 。

## 逐阶段复制指令
所有阶段通用格式：`执行 tasks/XX-name.md。遵守 AGENTS.md，读取 STATUS 和任务指定规格，直接实现、测试、记录状态；仅本阶段。` 不需要另外粘贴规格。

| 阶段 | 在 Codex 输入（复制单行） | 验收点 |
|---|---|---|
| 01 | 执行 tasks/01-bootstrap.md，按 AGENTS.md 实现并验证，仅本阶段。 | 本地应用、数据库和 CI 基础 |
| 02 | 执行 tasks/02-design.md，按 AGENTS.md 实现并验证，仅本阶段。 | 商城核心视觉定稿 |
| 03 | 执行 tasks/03-catalog-auth.md，按 AGENTS.md 实现并验证，仅本阶段。 | 真实商品数据、权限和供货后台 |
| 04 | 执行 tasks/04-orders-payments.md，按 AGENTS.md 实现并验证，仅本阶段。 | 支付到账才有采购任务 |
| 05 | 执行 tasks/05-fulfillment-refunds.md，按 AGENTS.md 实现并验证，仅本阶段。 | 采购、交付、售后和退款闭环 |
| 06 | 执行 tasks/06-demand-ai.md，按 AGENTS.md 实现并验证，仅本阶段。 | AI/规则导购、定制报价成交 |
| 07 | 执行 tasks/07-operations.md，按 AGENTS.md 实现并验证，仅本阶段。 | 管理台、利润与运营配置 |
| 08 | 执行 tasks/08-real-payment.md，按 AGENTS.md 实现并验证，仅本阶段。 | 真实支付适配，资质/实测不足则阻塞 |
| 09 | 执行 tasks/09-release-audit.md，按 AGENTS.md 实现并验证，仅本阶段。 | 发布审查、部署配置、上线阻塞清单 |

阶段内如果 Codex 中断，开新会话后发：`读取 docs/STATUS.md 和当前任务，查看 git status/diff，继续尚未通过的验收项；不要重做已通过内容。`
如果测试失败：`只修复当前阶段失败的验收项，复现问题后最小修改并重测，更新 STATUS，不改无关模块。`
视觉局部修正：`按截图指出的组件和 DESIGN.md 调整，仅修改相关 UI，不改业务逻辑，不整站重设计。`
重大需求变更：`先只更新受影响规格、DECISIONS 和阶段验收项，指出迁移风险；不要顺手改全站。`

## 三人起步职责（建议）
- 技术负责人：按顺序执行 Codex、审阅 Git diff、测试、部署；资金状态机需另一人复核。
- 商品/供应链负责人：真实商品、SKU 价格/授权/供货时效、交付和售后流程，整理可导入商品数据。
- 商务/运营负责人：潜在客户、需求、报价、主体/支付渠道与真实订单试运营，财务复核职责分离。

## 必须由经营者提供的上线输入
主体、联系方式、域名/服务器及合规核验、商户收款和退款能力（证书/密钥只通过安全配置）、已核实供应商与授权商品、隐私/退款/交易条款、合法通知渠道。可选 AI 服务凭证。未提供不妨碍本地开发，但不得公开假收款、假商品和虚假主体。中国大陆市场须核实适用备案/许可、电商与个保、生成式 AI 等要求；不是本包代替法律审核。支付文档： https://pay.wechatpay.cn/doc/v3/merchant/4012365342 。
