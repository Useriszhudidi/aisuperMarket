# 微信支付 Native、退款与对账

阶段 08A 使用普通商户直连 API v3、公钥验签、微信扫码支付。正式下单默认关闭。线上启用前须核准经营主体、商户 Native 产品权限、APPID 绑定、HTTPS 通知域名和小额真实渠道验收。公开正式收款仍关闭，真实商户资质与小额联调须独立验收。

## 渠道契约

| 用途 | API v3 |
| --- | --- |
| Native 下单 | `POST /v3/pay/transactions/native` |
| 按商户订单号查单 | `GET /v3/pay/transactions/out-trade-no/{out_trade_no}?mchid={mchid}` |
| 关单 | `POST /v3/pay/transactions/out-trade-no/{out_trade_no}/close` |
| 整单退款申请 | `POST /v3/refund/domestic/refunds` |
| 原退款查询 | `GET /v3/refund/domestic/refunds/{out_refund_no}` |
| 退款通知 | `POST /api/payments/wechat/refund-notification` |
| 交易账单 | `GET /v3/bill/tradebill`，普通商户 `ALL` |
| 资金账单 | `GET /v3/bill/fundflowbill`，按已授权账户 |
| 账单文件 | `GET /v3/billdownload/file`，签名申请及下载，使用申请响应中的摘要校验文件 |
| 支付通知 | `POST /api/payments/wechat/notification`，原文验签后解密 `TRANSACTION.SUCCESS` |
| 客户操作 | `POST /api/orders/{id}/payment/wechat?action=start\|check`，须有效会话、同源及订单归属 |

[Native 开发指引](https://pay.wechatpay.cn/doc/v3/merchant/4012791891) · [Native 下单](https://pay.wechatpay.cn/doc/v3/merchant/4012791877) · [商户订单号查单](https://pay.wechatpay.cn/doc/v3/merchant/4012791880) · [关单](https://pay.wechatpay.cn/doc/v3/merchant/4012791881) · [支付成功通知](https://pay.wechatpay.cn/doc/v3/merchant/4012791882) · [开发参数](https://pay.wechatpay.cn/doc/v3/merchant/4013070756) · [签名和验签](https://pay.wechatpay.cn/doc/v3/merchant/4012365342) · [微信支付公钥验签](https://pay.wechatpay.cn/doc/v3/merchant/4013053249) · [Native 易错点](https://pay.wechatpay.cn/doc/v3/merchant/4054257695) · [Native 官方接入用例](https://pay.wechatpay.cn/doc/v3/merchant/4061594150)

[退款申请](https://pay.wechatpay.cn/doc/v3/merchant/4012791883) · [退款查询](https://pay.wechatpay.cn/doc/v3/merchant/4012791884) · [退款通知](https://pay.wechatpay.cn/doc/v3/merchant/4012791886) · [交易账单](https://pay.wechatpay.cn/doc/v3/merchant/4012791887) · [资金账单](https://pay.wechatpay.cn/doc/v3/merchant/4012791888) · [账单下载](https://pay.wechatpay.cn/doc/v3/merchant/4012791889) · [交易字段](https://pay.wechatpay.cn/doc/v3/merchant/4013071246) · [资金字段](https://pay.wechatpay.cn/doc/v3/merchant/4013071249)

## 配置与开启

| 环境变量 | 说明 |
| --- | --- |
| `PAYMENT_PROVIDER` | 关闭时设为 `disabled`。`wechat` 与完整配置及上线审批引用共同控制新付款 |
| `WECHAT_PAY_LIVE_APPROVAL_REF` | 核准的新付款启用记录，默认空 |
| `WECHAT_PAY_REFUND_APPROVAL_REF` | 核准的历史退款提交权限，默认空，并要求订单退款审批 |
| `WECHAT_PAY_FUND_BILL_ACCOUNTS` | 渠道已授权的资金账单账户，逗号分隔，支持 `BASIC`、`OPERATION`、`FEES` |
| `WECHAT_PAY_MCHID`、`WECHAT_PAY_APPID` | 正式直连商户号及其已授权绑定的应用 |
| `WECHAT_PAY_MERCHANT_PRIVATE_KEY`、`WECHAT_PAY_MERCHANT_SERIAL` | 商户 API 私钥 PEM 与证书十六进制序列号 |
| `WECHAT_PAY_API_V3_KEY` | 商户 API v3 的 32 字节密钥 |
| `WECHAT_PAY_PUBLIC_KEY`、`WECHAT_PAY_PUBLIC_KEY_ID` | 微信支付公钥 PEM 与对应的 `PUB_KEY_ID_…` |
| `WECHAT_PAY_NOTIFY_URL`、`WECHAT_PAY_REFUND_NOTIFY_URL` | 公网 HTTPS 地址，分别指向 `/api/payments/wechat/notification` 和 `/api/payments/wechat/refund-notification` |

配置模板见 `.env.example`。从正式密钥管理器注入服务端运行环境。PEM 支持真实换行或字面 `\n`。部署及轮换时确保应用和核验命令使用同一商户、APPID、密钥与公钥 ID，保留历史订单所需的原商户配置，检查服务器时钟同步。验签成功后以渠道订单金额 `amount.total` 与快照对比。`payer_total` 是扣券后的用户支付金额。首次启用前须按真实账单校准收款和退款口径。付款二维码由服务端原样编码渠道返回的 `code_url`，适用于微信扫一扫。

## 恢复及值守

- 服务器定时调用 `pnpm payments:wechat:recover`，建议每分钟运行。单次至多处理 12 笔，按到期时间选择，订单锁与短租约允许重启恢复。HTTP 超时后先查原商户单号，确知未付时才按官方规则复用同号同参数。单笔最多发起 3 次下单请求。
- 关单从签名查单结果判断，并在发送关单请求前保存关单意图。已下单但未获得确证时保持待核验，收到空关单响应后再查单。确知未付款且渠道已关闭才允许有渠道订单的本地取消。原下单不确定且查无此单时，须等支付期限和缓冲期结束并取得验签的不存在结果，才按渠道无单处理。
- 重试逐步退避。自动核验达到上限时在 `/admin/payments?view=attempts` 和财务核查中显示待核查。部署操作员核对原正式商户并排除配置问题后，可用 `pnpm payments:wechat:recover -- --review` 发起有界重查。关闭新付款后保留原商户配置，历史交易仍可接收通知、查单、关单和核对账单。历史退款提交由独立授权控制，核验可继续执行。
- `pnpm refunds:wechat:recover` 续查历史退款。每批至多 12 笔，单笔外部结果未知时先查询原号。提交使用原请求键、原交易和原金额，最多 3 次同号提交。渠道关闭、异常或重试耗尽转原退款单人工核查，履约持续冻结。
- `pnpm payments:wechat:reconcile -- YYYY-MM-DD TRADE` 下载并核对一个北京时间账期。账户已获授权时可用 `BASIC`、`OPERATION` 或 `FEES`。次日上午 10 点以后核对前一天。文件只取经签名响应指定的官方固定路径，每份最多 8 MiB 和 5 万条明细。数字按字符串精确转换。超过自动退避上限后，可用 `--review` 重新核查。
- 财务核查页显示账单版本、差异、处理备注、最近运行和待核查数量。导入本身只写账单证据、差异和审计。补记收款或退款须走已有可信渠道验证。未生成账单、权限不足或完整性不通过时保留待核查。
- 异常到账继续走独立核查路径。部分退款和异常退款的渠道操作仍通过经核准的人工流程留档。

## 财务与采购口径

- 退款回包和通知在字段存在时记录原单金额、用户实付、退款面额、现金实退、应结金额、优惠退款和手续费追回。有效成交仍可核对订单面额。财务汇总使用可核对的应结口径，未知保留空值。微信退款手续费回收来自原可信退款证据，扣收手续费沿用财务登记。账单反映渠道记账或结算，银行可支配金额须另核对。
- 当前优惠或历史收款字段不足以确定应结金额时，保留可信成交和退款权利，采购等候财务核查。08B 未启用平台营销或自动处置复杂渠道优惠。
- 外部采购由有权财务依据唯一银行入账流水和渠道结算凭证确认可用资金、有效期及退款储备。08B 每笔银行依据最多授权一笔订单，仅覆盖明确可核对的采购预算。领取时在原订单锁内预留，成功并入已核验支出，明确未支出才释放。结果未知继续冻结。超预算、无预留或支出时点不清时仍登记已有实际支出，暂停履约。
- 真实采购、真实退款、银行划款、正式账单权限及实际结算仍须在经营者授权环境验证。

## 本地验收

使用隔离 PostgreSQL、运行时生成的 RSA / AES 测试密钥和进程内 HTTP transport。通过 `WECHAT_E2E=1 pnpm test:e2e` 运行 Native 支付、退款、采购控制及账单核查场景。隔离测试数据库不能启动生产模式，测试适配器没有真实网络回退，资金记录使用独立渠道标识。验收截图中的二维码来自隔离通道签名回包，用于展示和流程验证。真实商户联调、正式小额收款及实退仍待授权验收。
