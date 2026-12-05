import type { Metadata } from "next";
import { AuthForm } from "@/components/market/auth-form";
import { StatePanel, TextLink } from "@/components/market/ui";
import { authConfig } from "@/lib/auth/config";

export const metadata: Metadata = { title: "注册" };

export default function RegisterPage() {
  return <div className="wrap page-space">
    <header className="page-heading"><h1>创建账号</h1></header>
    {authConfig.registrationOpen ? <AuthForm register /> :
      <StatePanel icon="info" title="正式注册暂未开放" description="邮箱验证与密码找回须接入正式通知渠道。"
        action={<TextLink href="/login">登录现有账号</TextLink>} />}
  </div>;
}
