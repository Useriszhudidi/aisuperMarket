# 微信支付 Native 接入

阶段 08A 使用普通商户直连 API v3、公钥验签、微信扫码支付。正式下单默认关闭。线上启用前须核准经营主体、商户 Native 产品权限、APPID 绑定、HTTPS 通知域名和小额真实渠道验收。08B 完成可信退款前保持公开收款关闭。

## 渠道契约

| 用途 | API v3 |
| --- | --- |
| Native 下单 | `POST /v3/pay/transactions/native` |
| 按商户订单号查单 | `GET /v3/pay/transactions/out-trade-no/{out_trade_no}?mchid={mchid}` |
| 关单 | `POST /v3/pay/transactions/out-trade-no/{out_trade_no}/close` |
| 支付通知 | `POST /api/payments/wechat/notification`，原文验签后解密 `TRANSACTION.SUCCESS` |
| 客户操作 | `POST /api/orders/{id}/payment/wechat?action=start\|check`，须有效会话、同源及订单归属 |

[Native 开发指引](https://pay.wechatpay.cn/doc/v3/merchant/4012791891) · [Native 下单](https://pay.wechatpay.cn/doc/v3/merchant/4012791877) · [商户订单号查单](https://pay.wechatpay.cn/doc/v3/merchant/4012791880) · [关单](https://pay.wechatpay.cn/doc/v3/merchant/4012791881) · [支付成功通知](https://pay.wechatpay.cn/doc/v3/merchant/4012791882) · [开发参数](https://pay.wechatpay.cn/doc/v3/merchant/4013070756) · [签名和验签](https://pay.wechatpay.cn/doc/v3/merchant/4012365342) · [微信支付公钥验签](https://pay.wechatpay.cn/doc/v3/merchant/4013053249) · [Native 易错点](https://pay.wechatpay.cn/doc/v3/merchant/4054257695) · [Native 官方接入用例](https://pay.wechatpay.cn/doc/v3/merchant/4061594150)

## 配置与开启

| 环境变量 | 说明 |
| --- | --- |
| `PAYMENT_PROVIDER` | 关闭时设为 `disabled`。`wechat` 与完整配置及上线审批引用共同控制新付款 |
| `WECHAT_PAY_LIVE_APPROVAL_REF` | 经营者核准的启用记录引用 |
| `WECHAT_PAY_MCHID`、`WECHAT_PAY_APPID` | 正式直连商户号及其已授权绑定的应用 |
| `WECHAT_PAY_MERCHANT_PRIVATE_KEY`、`WECHAT_PAY_MERCHANT_SERIAL` | 商户 API 私钥 PEM 与证书十六进制序列号 |
| `WECHAT_PAY_API_V3_KEY` | 商户 API v3 的 32 字节密钥 |
| `WECHAT_PAY_PUBLIC_KEY`、`WECHAT_PAY_PUBLIC_KEY_ID` | 微信支付公钥 PEM 与对应的 `PUB_KEY_ID_…` |
| `WECHAT_PAY_NOTIFY_URL`、`WECHAT_PAY_REFUND_NOTIFY_URL` | 公网 HTTPS 地址，分别指向 `/api/payments/wechat/notification` 和 `/api/payments/wechat/refund-notification`。退款地址预留给 08B |

配置模板见 `.env.example`。从正式密钥管理器注入服务端运行环境。PEM 支持真实换行或字面 `\n`。部署及轮换时确保应用和核验命令使用同一商户、APPID、密钥与公钥 ID，保留历史订单所需的原商户配置，检查服务器时钟同步。验签成功后以渠道订单金额 `amount.total` 与快照对比。`payer_total` 是扣券后的用户支付金额。首次启用需确认商户优惠及实际账单口径，08A 未接入商户优惠核算。付款二维码由服务端原样编码渠道返回的 `code_url`，适用于微信扫一扫。

## 恢复及值守

- 服务器定时调用 `pnpm payments:wechat:recover`，建议每分钟运行。单次至多处理 12 笔，按到期时间选择，订单锁与短租约允许重启恢复。HTTP 超时后先查原商户单号，确知未付时才按官方规则复用同号同参数。单笔最多发起 3 次下单请求。
- 关单从签名查单结果判断，并在发送关单请求前保存关单意图。已下单但未获得确证时保持待核验，收到空关单响应后再查单。确知未付款且渠道已关闭才允许有渠道订单的本地取消。原下单不确定且查无此单时，须等支付期限和缓冲期结束并取得验签的不存在结果，才按渠道无单处理。
- 重试逐步退避。自动核验达到上限时在 `/admin/payments?view=attempts` 和财务核查中显示待核查。部署操作员核对原正式商户并排除配置问题后，可用 `pnpm payments:wechat:recover -- --review` 发起有界重查。关闭新付款后保留原配置供通知验签、查单和关单。
- 未付款没有采购记录。真实异常到账留原始凭证，财务从原核查入口处理。退款执行、退款回调及商户账单自动对账留待后续阶段。

## 本地验收

使用隔离 PostgreSQL、运行时生成的 RSA / AES 测试密钥和进程内 HTTP transport。通过 `WECHAT_E2E=1 pnpm test:e2e` 运行 Native 浏览器场景。验收截图中的二维码来自隔离通道签名回包，用于展示和流程验证。真实商户联调、正式小额收款及实退仍待授权验收。
