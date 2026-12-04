# 01 基础工程（先做此任务）
Read: docs/ENGINEERING.md 的架构/安全/发布，docs/PRODUCT.md 的定位与角色。
目标：在当前目录初始化可运行全栈应用，保留本指令包。检查 git、node、pnpm、Docker，确认兼容版本；初始化时若脚手架拒绝非空目录，在临时目录生成并安全合并，不覆盖本包。创建 lockfile、.gitignore、.env.example、Docker Compose PostgreSQL、Prisma 初始配置、基础 layout、环境校验、/api/health、README 运行说明、测试与 CI 基础。CI 后续启用真实集成/E2E。生产 env 缺失明确失败，开发不需要付费凭证。数据库测试独立，seed 仅开发测试。
验收：pnpm install、lint、typecheck、test、build，启动本地数据库并验证连接和 health（环境缺 Docker 则记录阻塞，不假称通过）；README 让新同事能启动。不要开发商品或支付。更新 STATUS，提交本地 Git。
