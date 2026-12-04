# 技术契约 v1

## 架构
Next.js App Router + TypeScript strict + Tailwind CSS + shadcn/ui 按需 + Lucide + PostgreSQL + Prisma；Node 22+ 选当前仍受支持且与依赖兼容的版本，pnpm 锁定；选择维护良好、与版本兼容的认证库（如 Auth.js），支持安全 Cookie 会话、密码哈希、限流、登录/注册，生产账号验证/密码找回策略与合法通知渠道需明确。Next Route Handlers 用于外部回调；内部读写可采用 server actions 或 handlers，统一 service 层。Zod 校验输入；Vitest 测核心规则，Playwright 测关键流程。单仓单服务，Docker Compose 本地 PostgreSQL；生产单机容器/反向代理 TLS + 持久 PostgreSQL + 异地加密备份。避免海外 CDN/字体依赖，目标用户网络实测。服务端按需渲染，不使用静态导出作为交易站部署。具体版本由阶段 01 锁定，检查官方兼容文档，不盲目升级。

目录建议：src/app/(store)、src/app/account、src/app/admin、src/app/api；src/components/{ui,store,admin}；src/lib/{auth,db,validation}；src/server/{catalog,orders,payments,procurement,delivery,requests,support,ai,reports}；prisma/{schema.prisma,migrations,seed}；tests/{unit,integration,e2e}。目录可按现有约定微调，记录决定。

## 数据实体（名字可微调，含义不能丢）
User/Session/VerificationToken；Category/Product/Sku；Supplier/SupplierOffer（多报价，关联 SKU、成本分、授权、有效期、时效、状态）；Demand/Quote（报价版本与快照、有效期、客户归属、报价条款）；Order/OrderItem（唯一单号、客户、SKU、价格/成本估计/条款/供货快照；一个订单一个 item）；Payment/PaymentEvent（provider、外部流水唯一、实收分、币种、状态、验签事件摘要、幂等键）；Procurement（orderId 唯一、供货来源、实际成本分、状态、操作人、供应商订单号）；Delivery（可多版本、交付方式、脱敏摘要、凭证引用、客户确认时间、物流信息可选）；SupportTicket/SupportMessage；Refund（订单、金额、渠道流水唯一、审核、状态）；AuditLog（操作者、动作、对象、脱敏变化、时间）；UsageQuota（原子配额，AI 才启用）。所有实体有必要外键、唯一约束、索引和时间戳；删除使用下架/归档，不级联删除交易记录。付款信息、报价、交付与订单归属不接受前端信任。凭证如需平台存储使用应用层加密和独立密钥；首版优先供应商直接授权到客户账户，不存第三方登录密码。资料使用鉴权下载/短时链接，禁止公开目录、任意 URL 拉取与路径穿越。

## 状态机（分开存储，展示状态可派生）
- Order lifecycle: OPEN → COMPLETED 或 CANCELLED；CANCELLED 仅未付款且无待处理/不明支付时；完成后仍可售后退款，历史不抹去。退款成功的展示优先于完成。
- Payment: PENDING → SUCCEEDED / CLOSED / FAILED；异常晚到账不静默丢失，查单/对账并锁单转人工处理。SUCCEEDED 不覆盖为 FAILED；退款另建记录。最多一个成功实收付款；并发/重复/不同流水的异常款项单独记录并告警，不创建第二次采购。人工核验与第三方回调统一走可信入账服务。
- Procurement: PENDING（可信入账事务创建）→ PROCESSING → PURCHASED / FAILED；PENDING 可在退款申请时冻结/取消；FAILED 可经审计显式重试；PROCESSING 状态不允许并发退款执行，先核实是否实际采购，不能用改状态冒充外部回退。未付订单完全没有采购记录。
- Delivery: PENDING → DELIVERED → ACCEPTED；允许有审计记录的补交付；仅采购已确认/合法自有服务履约记录确认后交付，且无退款冻结，验收后 order COMPLETED。物流 SKU 记录配送单号，发货与签收分开表达；服务 SKU 可人工记录里程碑与最终验收，不开发复杂项目管理。
- Refund: REQUESTED → APPROVED / REJECTED → PROCESSING → SUCCEEDED / FAILED（FAILED 经核验可重试，不能重复退款）；任一活跃退款冻结新采购/交付，客服与财务明确核查采购冲突；退款实退渠道核验后才成功。订单金额全额为上限；唯一成功整单退款；成功后禁新增采购及交付，不自动撤销已发生的外部行为。
- Demand: NEW → CONTACTED → QUOTED → CONVERTED / CLOSED；Quote: DRAFT → SENT → ACCEPTED / EXPIRED / WITHDRAWN；接受仅有效且供货条件满足，事务唯一生成订单。
- Support: OPEN → IN_PROGRESS → RESOLVED / CLOSED；客户可追加消息或重开按策略。

## 事务与边界
关键写入锁定 order 行或使用可重试 Serializable/CAS，统一 lock order（先 order 再关联实体），避免竞态；支付确认、退款申请/批准/完成、采购领取/完成、交付均调用同一状态校验服务。外部网络调用不要包在长事务，先持久化操作意图及唯一幂等键，再调用，再查询确认；超时/不明状态禁止盲重试或改为失败。支付回调验签和解密后核对商户号/appid/本地单号/金额/币种/渠道状态，重复通知安全返回；不以浏览器跳转为支付凭证。Mock 仅开发测试，生产启动时验证无 mock 路由/开关/默认密码；无真实支付则禁结账或允许合法人工渠道。人工收款必须核对正式商户真实入账流水和金额，金融角色实名审计，客户截图不是依据。采购由运营领取且人工确认真实供应商付款，若价格超过快照或低于毛利底线，暂停并人工决策（客户价不变；不能履约则退款）。采购操作记录实际成本/凭证。实际采购支出、已退款、供应商追回金额、渠道手续费应分别记账，未知不当 0。净销售额=实收−已确认退款；已知贡献毛利=净销售额−实际采购成本+已确认追回成本−实际支付手续费（手续费追回可单独记，避免重复计算），不含税/固定成本，未知标注。

## 安全与验证
所有 mutation 服务端角色+所有权+输入校验；不可预测 ID 不代替鉴权；密码可靠哈希，登录/表单限流，CSRF/Origin 校验，安全 Cookie，避免 XSS/SQL 注入，上传限类型/体积且鉴权（不必要则只保存外部授权引用），敏感字段脱敏、最小日志、审计日志不含密钥；无默认管理员密码，生产一次性安全初始化，密码找回/账号验证上线前测试。环境配置 .env.example 不含实际值；支付/AI 默认关闭。提供 pnpm lint、typecheck、test、test:integration、test:e2e、build、db:migrate、db:seed 脚本；CI 使用隔离测试数据库。单元+真实数据库集成覆盖事务、越权与并发；E2E 客户/运营/财务使用隔离测试数据。日志保留摘要，失败才展开相关片段。

## 发布
环境变量校验，健康检查不泄露数据库细节，限流可在单机 DB 或反代实现，不加 Redis；数据库迁移备份/恢复演练，镜像版本回退策略（不可逆迁移先备份，不默认回滚 schema），HTTPS、日志轮转、告警、最小权限、定期备份。开发测试与生产数据/支付凭证完全分离。未经用户授权只生成部署配置和说明，不实际对公网发布。
