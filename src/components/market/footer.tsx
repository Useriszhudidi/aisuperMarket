import Link from "next/link";
import { Brand } from "./header";
import { MarketDialog } from "./dialog";
import { Icon } from "./icon";

const policies = [
  { title: "服务条款", body: "正式交易以开通后的服务条款、商品详情及订单确认信息为准。" },
  { title: "隐私政策", body: "需求描述用于本次商品匹配。匿名描述不长期留存，个人需求仅在登录并确认提交后保存。请勿输入联系方式、证件信息或业务密钥。" },
  { title: "退款与售后", body: "正式交易开通后，退款与售后按对应商品条款及适用规定办理。" },
];

export function Footer() {
  return <footer className="site-footer">
    <div className="wrap">
      <div className="footer-grid">
        <div><Brand /><p>面向个人与企业的 AI 商品与服务商城。</p></div>
        <div><h2>选购商品</h2><Link href="/market">全部商品</Link><Link href="/request">AI 需求导购</Link><Link href="/enterprise">企业定制</Link></div>
        <div><h2>交易与政策</h2>{policies.map(({ title, body }) => <MarketDialog key={title} title={title}
          trigger={title} triggerClass="footer-link"><p>{body}</p></MarketDialog>)}</div>
        <div><h2>平台信息</h2><p>经营主体待公示</p><p>联系渠道暂未开放</p></div>
      </div>
      <div className="footer-bottom"><span>AI 超市</span><span><Icon name="info" size={15} />简体中文 · CNY 人民币</span></div>
    </div>
  </footer>;
}
