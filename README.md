# AI 超市

当前项目包含阶段 01 基础工程与阶段 02 商城视觉预览。

## 本地启动

需要 Node.js 22.18+、pnpm 10+ 和 Git。优先复用已有本地 PostgreSQL，并为项目创建专用开发库。首次在仓库根目录运行 `pnpm install --frozen-lockfile`。

### 连接开发数据库

使用已有本地实例时，将项目专用开发库的连接串写入仓库根目录的 `.env`。运行 `prisma migrate dev` 的本地开发角色需要能创建影子库，或提供预先配置的本地影子库。没有可复用实例时，可从以下两种方式中任选其一。

**Docker Compose**。使用仓库的 PostgreSQL 17 配置，默认端口为 5432。

```bash
cp -n .env.example .env
docker compose up -d --wait postgres
```

**macOS 原生 PostgreSQL**。通过 Homebrew 安装 `postgresql@17`。在可写的 Homebrew 前缀中可用当前用户安装。首次配置在仓库根目录执行以下命令，端口 55432 和 `.env` 应可用于此项目。

```bash
brew install postgresql@17

(
  set -eu
  umask 077
  pg_bin="$(brew --prefix postgresql@17)/bin"
  pg_root="$HOME/Library/Application Support/AI-Market/pg17"
  test ! -e "$pg_root"
  test ! -e .env
  if lsof -tiTCP:55432 -sTCP:LISTEN >/dev/null; then
    echo "端口 55432 已被占用" >&2
    exit 1
  fi
  mkdir -p "$pg_root/socket"
  "$pg_bin/initdb" -D "$pg_root/data" --auth-local=peer --auth-host=scram-sha-256 \
    --username="$(id -un)" --encoding=UTF8 --locale=C --no-instructions
  cat >> "$pg_root/data/postgresql.conf" <<EOF
listen_addresses = '127.0.0.1'
port = 55432
unix_socket_directories = '$pg_root/socket'
unix_socket_permissions = 0700
timezone = 'UTC'
log_timezone = 'UTC'
EOF
  "$pg_bin/pg_ctl" -D "$pg_root/data" -l "$pg_root/server.log" -w start

  market_secret="$(openssl rand -hex 24)"
  AI_MARKET_BOOTSTRAP_SECRET="$market_secret" "$pg_bin/psql" -X -v ON_ERROR_STOP=1 \
    -h "$pg_root/socket" -p 55432 -d postgres <<'SQL'
\getenv app_password AI_MARKET_BOOTSTRAP_SECRET
CREATE ROLE ai_market LOGIN CREATEDB PASSWORD :'app_password';
CREATE DATABASE ai_market OWNER ai_market;
SQL
  set -C
  printf 'DATABASE_URL="postgresql://ai_market:%s@127.0.0.1:55432/ai_market?schema=public"\nNODE_ENV="development"\nAI_ENABLED="false"\nPAYMENT_PROVIDER="disabled"\n' "$market_secret" > .env
)
```

原生开发库由当前用户手动启停。首次配置成功后，使用以下命令管理同一实例。

```bash
pg_bin="$(brew --prefix postgresql@17)/bin"
pg_root="$HOME/Library/Application Support/AI-Market/pg17"
"$pg_bin/pg_ctl" -D "$pg_root/data" -l "$pg_root/server.log" -w start
# 停止开发库时执行
"$pg_bin/pg_ctl" -D "$pg_root/data" -m fast -w stop
```

### 启动应用并检查数据库

使用未导出其他 `DATABASE_URL` 的本地终端，从项目 `.env` 读取开发连接。该文件已被 Git 忽略。

```bash
pnpm db:generate
pnpm db:migrate
pnpm dev
```

打开 `http://localhost:3000`。另开终端执行 `curl -i http://localhost:3000/api/health`。数据库连接成功时应返回 HTTP 200 和 `{"status":"ok"}`。停掉专用开发库后，接口应返回 HTTP 503 和 `{"status":"unavailable"}`。随后恢复开发库。阶段 03 已提交认证与商品数据迁移，首次启动时应用该迁移。

## 管理员与测试数据

- 生产需设置 `AUTH_BASE_URL` 为实际的 HTTPS 来源，`AUTH_SECRET` 由部署方生成并保管，可使用 `openssl rand -hex 32`。反向代理必须覆盖 `x-market-client-ip`，并隔离应用端口，才应设置 `AUTH_PROXY_IP_HEADER=x-market-client-ip`。未配置可信来源时，登录限流使用共享计数。
- 迁移完成后，在可信终端运行一次 `pnpm db:bootstrap-admin`。初始密码至少 16 字符，由标准输入读取。已有管理员或用过初始化标记时会拒绝重复创建。账号状态、角色和停用由管理员在 `/admin/users` 查看与维护。
- 生产公开注册、邮箱验证与密码找回待接入正式通知渠道。生产结账与支付暂未开放。

```bash
read -rs admin_password
printf '%s' "$admin_password" | AUTH_BOOTSTRAP_EMAIL='管理员的实际邮箱' pnpm db:bootstrap-admin
unset admin_password
```

演示 seed 需要开发或测试模式、`DEMO_SEED=1` 及本机隔离库，例如 `ai_market_dev`。示例商品标记为演示，生产目录不会展示。测试使用两个新建的独立库，例如 `ai_market_stage03_test` 与 `ai_market_stage03_e2e`。在各自库应用迁移和 seed 后，分别运行集成测试和 E2E。

```bash
# 先设置 TEST_DATABASE_URL 和 E2E_DATABASE_URL 为已创建的本地隔离数据库地址。
for stage_db in "$TEST_DATABASE_URL" "$E2E_DATABASE_URL"; do
  DATABASE_URL="$stage_db" pnpm db:migrate:deploy
  DATABASE_URL="$stage_db" NODE_ENV=test DEMO_SEED=1 pnpm db:seed
done

pnpm test:integration
pnpm exec playwright install chromium
pnpm test:e2e
```

如需使用已安装的 Chrome，运行 E2E 时将 `CHROME_EXECUTABLE` 指向其可执行文件。测试在新建库内验证一次性管理员初始化。

## 验证

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:integration
```

`db:seed` 仅限开发/测试。生产必须配置 `DATABASE_URL`；支付与 AI 默认关闭，生产禁止 mock 支付。CI 当前运行静态检查、单元测试和构建，阶段 03 的 CI 配置包含独立 PostgreSQL 服务、数据库迁移、集成测试和浏览器 E2E。

## 开发指令包

这是规格和阶段任务，不是已开发好的应用。解压后，将本目录内容作为 Git 私有项目根目录（若已有代码，先备份并合并，不覆盖已有 AGENTS.md）。用 Codex 打开项目根目录。先阅读本 README，无须把全文贴进对话。任务文件只按当前阶段加载。

## 使用方式
1. 在 Codex 桌面端打开此文件夹；或在终端 `cd` 进入后使用 `codex`。若无 Git 仓库则 `git init`。可通过 GitHub 网页创建空私有仓库，等确认后再绑定 remote，不把真实密钥提交。按本地启动说明准备 Node、pnpm、Git 和本地 PostgreSQL 环境。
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
