# 09 全链路验收、视觉审查与上线准备
Read: docs/STATUS.md、docs/PRODUCT.md 上线门槛、docs/ENGINEERING.md 安全/发布、docs/DESIGN.md。
使用 better-interface（若已审核安装）审查真实运行界面，按高影响问题修复，必要时按需调用 better-accessibility 等，不重新设计整个站。用 Playwright 在 1440/1024/768/390 检查首页、商品、详情、结账、订单、需求、管理、退款；截图存本地，检查键盘、焦点、对比、空/错/加载/长文案。运行全部 lint、typecheck、unit、integration、e2e、production build；验证真实数据库迁移与备份恢复，检查秘密泄露、权限、CSRF、注入、限流、越权、支付幂等与采购退款竞态。输出 docs/RELEASE.md（测试命令与结果、已知风险、生产 env 清单、上线/回滚/备份/运维步骤、可选 AI 接入、商户资质和真实支付测试状态）。制作 Dockerfile/生产 compose/反向代理 HTTPS 配置示例、数据库非公开、health、最小权限和备份脚本；不要自动购买服务器或发布公网。检查经营主体、真实授权、政策、备案/许可、数据保护、AI 合规、退款及商户实收实退；缺失时列为明确上线阻塞。最后只提交已验证本地改动，不自动 push。
验收：两条成交路径端到端通过，人工/真实支付与 mock 边界验证，关键安全测试通过，生产配置无 mock、演示账号、默认密码，关键路由无死链接；缺资质或真实资金测试则标记“本地验收完成/正式上线阻塞”，不是“正式上线成功”。更新 STATUS，提交。
