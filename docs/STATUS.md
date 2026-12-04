# 当前状态

- 阶段 04A 订单与结账已完成。沿用阶段 02 视觉规范，等待阶段 04B。
- 账号支持登录、退出、个人中心及开发注册。Better Auth 负责密码哈希和 PostgreSQL 会话，管理读写按 CUSTOMER、OPS、FINANCE、ADMIN 在服务端鉴权。
- 管理后台包含 /admin、/admin/categories、/admin/products、/admin/skus、/admin/suppliers、/admin/offers、/admin/users，支持搜索、状态筛选、分页和按权限编辑、上下架及归档，写入有审计。
- 首页、/market、/product/[slug] 和规则导购读取真实目录。独立商品素材可配置。公开 DTO 排除供应商成本、联系资料和授权证据；固定价资格随授权、供货有效期与整数毛利重新核验，失效时保留询价。
- PostgreSQL 17.12 本地开发库已应用 `20261204091044_stage03_catalog_auth`；真实隔离库通过迁移、Prisma generate、测试 seed 与集成验证。
- 本地通过 `pnpm lint`、`pnpm typecheck`、`pnpm test`（7 项）、`pnpm test:integration`（4 项）、`pnpm test:e2e`（Chrome 4 项）及 `pnpm build`。
- 生产模式在本地隔离库验证了无默认管理员、一次性初始化、Secure/HttpOnly/SameSite Cookie、演示 seed 拒绝和生产目录过滤演示。GitHub Actions 已配置 PostgreSQL 测试服务，本阶段验收使用本地运行结果。
- [阶段 03 截图](qa/stage-03/)覆盖桌面工作台、商品新增与列表、供应商、账号，以及 390px 筛选抽屉。已修复滚动后关闭按钮移出视口的问题。
- 04A 开始前核对阶段 03 提交 `cd43044`，本地应用 `/api/health` 实测 HTTP 200。
- `/checkout/[skuId]`、`/account/orders`、`/account/orders/[id]` 和 `/admin/orders` 已接入真实数据库。支持查询、分页、状态筛选、详情及客户取消自己的未付款订单。
- 提交仅接受签名确认与幂等键。服务端重验账户、分类、商品、规格、授权、供货期限和毛利，并用人民币整数分生成订单。价格或条款变化后要求重新确认。
- 本地 PostgreSQL 已应用 `20261204115958_stage04a_orders_checkout`。数据库约束固定一单一 SKU、数量 1，并保护价格、成本、供应商方案和条款快照。未核验付款的订单无法关联采购记录。
- 04A 本地验收通过 `pnpm lint`、`pnpm typecheck`、`pnpm test`（10 项）、`pnpm test:integration`（8 项）、`pnpm test:e2e`（Chrome 6 项）和 `pnpm build`。覆盖并发幂等、价格篡改、越权、供货或授权失效、条款变化、快照不可变和取消。
- 生产模式使用本地隔离库实测。合资格的固定价商品不显示结账入口，直接访问结账页显示关闭，已登录的下单请求返回 HTTP 403，订单、付款和采购均无新增。
- 上线仍待正式通知渠道、经营主体与商户资质、真实供应商授权、支付凭证及部署环境。阶段 04B 的支付核验与采购任务流程尚未开始。
