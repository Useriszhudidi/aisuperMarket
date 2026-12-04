import type { Metadata } from "next";
import { AuthForm } from "@/components/market/auth-form";

export const metadata: Metadata = { title: "登录" };

export default function LoginPage() {
  return <div className="wrap page-space">
    <header className="page-heading"><h1>登录</h1><p>登录后可查看自己的账号信息。</p></header>
    <AuthForm />
  </div>;
}
