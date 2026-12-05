import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import "./storefront.css";
import "./admin.css";


export const metadata: Metadata = {
  title: { default: "AI 超市", template: "%s | AI 超市" },
  description: "浏览 AI 软件、工作流、模型与算力，按场景选购适合个人或团队的商品与服务。",
};

export const viewport: Viewport = { themeColor: "#f8f9f6" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
