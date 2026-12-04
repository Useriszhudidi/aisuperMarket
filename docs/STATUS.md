# 当前状态

- 阶段 03 商品与运营基础已完成。沿用阶段 02 视觉规范。阶段 04 尚未开始。
- 账号支持登录、退出、个人中心及开发注册。Better Auth 负责密码哈希和 PostgreSQL 会话，管理读写按 CUSTOMER、OPS、FINANCE、ADMIN 在服务端鉴权。
- 管理后台包含 /admin、/admin/categories、/admin/products、/admin/skus、/admin/suppliers、/admin/offers、/admin/users，支持搜索、状态筛选、分页和按权限编辑、上下架及归档，写入有审计。
- 首页、/market、/product/[slug] 和规则导购读取真实目录。独立商品素材可配置。公开 DTO 排除供应商成本、联系资料和授权证据；固定价资格随授权、供货有效期与整数毛利重新核验，失效时保留询价。
- PostgreSQL 17.12 本地开发库已应用 `20261204091044_stage03_catalog_auth`；真实隔离库通过迁移、Prisma generate、测试 seed 与集成验证。
- 本地通过 `pnpm lint`、`pnpm typecheck`、`pnpm test`（7 项）、`pnpm test:integration`（4 项）、`pnpm test:e2e`（Chrome 4 项）及 `pnpm build`。
- 生产模式在本地隔离库验证了无默认管理员、一次性初始化、Secure/HttpOnly/SameSite Cookie、演示 seed 拒绝和生产目录过滤演示。GitHub Actions 已配置 PostgreSQL 测试服务，本阶段验收使用本地运行结果。
- [阶段 03 截图](qa/stage-03/)覆盖桌面工作台、商品新增与列表、供应商、账号，以及 390px 筛选抽屉。已修复滚动后关闭按钮移出视口的问题。
- 上线阻塞为正式通知渠道、经营主体与商户资质、真实供应商授权、支付凭证和部署环境。生产公开注册、邮箱验证、密码找回和正式交易暂未开放。
