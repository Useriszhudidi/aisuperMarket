import { StatePanel, TextLink } from "@/components/market/ui";

export default function NotFound() {
  return <div className="wrap page-space">
    <StatePanel heading="h1" title="找不到此页面" icon="box" description="商品可能尚未开放，或链接已失效。"
      action={<TextLink href="/market">浏览全部商品</TextLink>} />
  </div>;
}
