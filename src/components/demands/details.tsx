import { WorkInputs, WorkNotice } from "@/components/admin/work-filter";
import Link from "next/link";
import { Pagination } from "@/components/market/pagination";
import { PreviewNote, Search, StatePanel, TextLink } from "@/components/market/ui";
import { orderDate, orderMoney } from "@/components/orders/details";
import { scenarios } from "@/lib/catalog/types";
import { demandEvents, demandSources, demandStatuses, quoteStatuses } from "@/lib/demands/labels";
import { deliveryOptions, restrictionLabels } from "@/lib/guide/contract";
import { quoteState } from "@/server/demands/quotes";
import type { customerDemand, listDemands, listQuotes, ownedQuote, staffDemand, supplierOptions } from "@/server/demands/read";
import { DemandActionForm } from "./forms";

type CustomerDemand = NonNullable<Awaited<ReturnType<typeof customerDemand>>>;
type StaffDemand = NonNullable<Awaited<ReturnType<typeof staffDemand>>>;
type CustomerQuote = NonNullable<Awaited<ReturnType<typeof ownedQuote>>>;
type Quote = CustomerQuote | NonNullable<StaffDemand["quote"]>["versions"][number];
type Offer = Awaited<ReturnType<typeof supplierOptions>>[number];

function Options({ name, label, current, labels }: { name: string; label: string; current?: string; labels: Record<string, string> }) {
  return <select name={name} aria-label={label} className="admin-status-filter" defaultValue={current ?? ""}>
    <option value="">全部{label}</option>
    {Object.entries(labels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
  </select>;
}

export function DemandList({ result, staff }: { result: Awaited<ReturnType<typeof listDemands>>; staff: boolean }) {
  const path = staff ? "/admin/demands" : "/account/demands";
  const href = (page: number) => `${path}?${new URLSearchParams({ ...result.filters, page: String(page), q: result.q, status: result.status ?? "", source: result.source ?? "" })}`;
  return <div className="fulfillment-stack">
    <WorkNotice filters={result.filters} path={path} />
    <div className="admin-toolbar"><Search id="demand-search" label="搜索需求" action={path} defaultValue={result.q} placeholder="搜索需求描述"
      extra={<><WorkInputs filters={result.filters} /><Options name="status" label="状态" labels={demandStatuses} current={result.status} />
        <Options name="source" label="来源" labels={demandSources} current={result.source} /></>} /></div>
    <p className="admin-count">共 {result.total} 条需求</p>
    {result.rows.length ? <div className="admin-table-scroll" tabIndex={0} role="region" aria-label="需求列表">
      <table className="admin-table"><thead><tr><th scope="col">需求</th><th scope="col">来源</th><th scope="col">处理状态</th>
        <th scope="col">更新时间</th></tr></thead>
        <tbody>{result.rows.map((row) => <tr key={row.id}>
          <th scope="row"><Link href={`${path}/${row.id}`} className="text-link">{row.description.slice(0, 52)}{row.description.length > 52 ? "…" : ""}</Link></th>
          <td>{demandSources[row.source]}</td><td>{demandStatuses[row.status]}</td><td>{orderDate(row.updatedAt)}</td>
        </tr>)}</tbody>
      </table>
    </div> : <StatePanel title="暂无符合条件的需求" description="可以调整搜索词或筛选条件。" />}
    <Pagination page={result.page} pages={result.pages} href={href} />
  </div>;
}

function DemandSummary({ demand, customer = false }: { demand: CustomerDemand | StaffDemand; customer?: boolean }) {
  return <section className="form-panel"><h2>需求信息</h2><p className="aftercare-thread">{demand.description}</p>
    <dl className="summary-list">
      {customer && <div><dt>当前进度</dt><dd>{demandStatuses[demand.status]}</dd></div>}
      <div><dt>来源</dt><dd>{demandSources[demand.source]}</dd></div>
      {!customer && <div><dt>处理状态</dt><dd>{demandStatuses[demand.status]}</dd></div>}
      {demand.inquirySku && <div><dt>询价规格</dt><dd>{demand.inquirySku.product.name} · {demand.inquirySku.name}</dd></div>}
      {demand.scenario && <div><dt>使用场景</dt><dd>{scenarios.find(({ id }) => id === demand.scenario)?.name ?? demand.scenario}</dd></div>}
      {demand.deliveryKind && <div><dt>交付类型</dt><dd>{deliveryOptions.find(([id]) => id === demand.deliveryKind)?.[1]}</dd></div>}
      {(demand.budgetMinCents !== null || demand.budgetCents !== null) && <div><dt>预算</dt><dd>
        {demand.budgetMinCents !== null && `最低 ${orderMoney(demand.budgetMinCents)} `}
        {demand.budgetCents !== null && `最高 ${orderMoney(demand.budgetCents)}`}</dd></div>}
      {demand.deliveryRequirements && <div><dt>交付要求</dt><dd className="aftercare-thread">{demand.deliveryRequirements}</dd></div>}
      {demand.restrictions.length > 0 && <div><dt>限制条件</dt><dd>{demand.restrictions.map((key) =>
        restrictionLabels[key as keyof typeof restrictionLabels] ?? key).join("、")}</dd></div>}
      <div><dt>提交时间</dt><dd>{orderDate(demand.createdAt)}</dd></div>
    </dl>
  </section>;
}

function DemandTimeline({ events }: { events: CustomerDemand["events"] | StaffDemand["events"] }) {
  return <section className="form-panel"><h2>处理进度</h2>
    {events.length ? <ol className="fulfillment-timeline">{events.map((event) => <li key={event.id}>
      <strong>{demandEvents[event.action] ?? event.action}</strong>
      <p>{orderDate(event.createdAt)}{"actor" in event && ` · ${event.actor.name}${event.internal ? " · 内部" : ""}`}</p>
      {event.note && <p className="aftercare-thread">{event.note}</p>}
    </li>)}</ol> : <p>正在等待处理。</p>}
  </section>;
}

function Conversion({ order, staff = false }: { order: Quote["order"]; staff?: boolean }) {
  if (!order) return null;
  const payment = order.payments.find(({ status }) => status === "SUCCEEDED");
  const pending = order.payments.some(({ status }) => status === "PENDING");
  return <div className="order-actions"><TextLink href={staff ? `/admin/orders?q=${encodeURIComponent(order.number)}` : `/account/orders/${order.id}`}>{order.number}</TextLink>
    <span>{order.status === "COMPLETED" ? "已完成" : order.status === "CANCELLED" ? "订单已取消" : payment ? "已付款" : pending ? "已下单 · 付款待核验" : order.expiresAt <= new Date() ? "已下单 · 付款已截止" : "已下单 · 待付款"}
      {payment?.provider === "mock" && " · 开发模拟"}</span>
  </div>;
}

export function CustomerDemandView({ demand }: { demand: CustomerDemand }) {
  const endpoint = `/api/demands/${demand.id}/action`;
  const versions = demand.quote?.versions ?? [];
  return <div className="fulfillment-stack">
    <DemandSummary demand={demand} customer />
    {!demand.confirmedAt && demand.status !== "CLOSED" && <section className="form-panel"><h2>确认人工线索</h2>
      <p>运营已将这条需求关联到你的账户。核对描述后确认，运营才能为你发送报价。</p>
      <DemandActionForm endpoint={endpoint} values={{ action: "confirm" }} label="确认这条需求">
        <label className="admin-check-row"><input type="checkbox" required /><span>我确认这是我的需求。</span></label>
      </DemandActionForm>
    </section>}
    <section className="form-panel"><h2>报价</h2>
      {versions.length ? <ol className="fulfillment-timeline">{versions.map((version) => <li key={version.id}>
        <TextLink href={`/account/quotes/${version.id}`}>{version.title} · 第 {version.number} 版</TextLink>
        <p>{quoteStatuses[quoteState(version.status, version.expiresAt)]} · {orderMoney(version.amountCents)}</p>
        <Conversion order={version.order} />
      </li>)}</ol> : <p>运营发送正式报价后会在这里显示。</p>}
    </section>
    {demand.confirmedAt && demand.status !== "CLOSED" && <section className="form-panel"><h2>补充需求</h2>
      <DemandActionForm endpoint={endpoint} values={{ action: "supplement" }} label="提交补充说明">
        <label className="field"><span>补充说明</span><textarea name="note" minLength={2} maxLength={1000} required /></label>
      </DemandActionForm>
    </section>}
    <DemandTimeline events={demand.events} />
  </div>;
}

function QuoteTerms({ quote, summarized = false }: { quote: Quote; summarized?: boolean }) {
  return <dl className="summary-list">
    {!summarized && <>
      <div><dt>报价版本</dt><dd>第 {quote.number} 版 · {quoteStatuses[quoteState(quote.status, quote.expiresAt)]}</dd></div>
      <div><dt>销售金额</dt><dd>{orderMoney(quote.amountCents)}</dd></div>
    </>}
    <div><dt>交付范围</dt><dd className="aftercare-thread">{quote.scope}</dd></div>
    <div><dt>交付周期</dt><dd>{quote.timing}</dd></div>
    <div><dt>验收标准</dt><dd className="aftercare-thread">{quote.acceptanceCriteria}</dd></div>
    <div><dt>使用限制</dt><dd className="aftercare-thread">{quote.limits}</dd></div>
    <div><dt>退款条款</dt><dd className="aftercare-thread">{quote.refundTerms}（版本 {quote.refundPolicyVersion}）</dd></div>
    {!summarized && <div><dt>报价截止时间</dt><dd>{orderDate(quote.expiresAt)}</dd></div>}
    {quote.sentAt && <div><dt>发送时间</dt><dd>{orderDate(quote.sentAt)}</dd></div>}
    {quote.acceptedAt && <div><dt>接受时间</dt><dd>{orderDate(quote.acceptedAt)}</dd></div>}
  </dl>;
}

export function CustomerQuoteView({ quote, checkout }: { quote: CustomerQuote; checkout: boolean }) {
  const status = quote.status;
  return <section className="form-panel customer-quote"><h2>{quote.title}</h2>
    <div className="transaction-highlight">
      <div><p className="field-hint">销售金额</p><p className="order-total">{orderMoney(quote.amountCents)}</p></div>
      <div><p className="field-hint">第 {quote.number} 版 · {quoteStatuses[status]}</p>
        <p>报价截止时间 <time dateTime={quote.expiresAt.toISOString()}>{orderDate(quote.expiresAt)}</time></p></div>
    </div>
    <QuoteTerms quote={quote} summarized />
    <Conversion order={quote.order} />
    {status !== "SENT" && !quote.order && <PreviewNote>此版本仅供查阅，当前无法接受。</PreviewNote>}
    {status === "SENT" && <>
      {checkout && quote.confirmation ? <DemandActionForm endpoint={`/api/quotes/${quote.id}/accept`} label="接受报价并创建订单" primary next="/account/orders"
        values={{ confirmation: quote.confirmation, accepted: true }}>
        <label className="admin-check-row"><input type="checkbox" required /><span>我已核对金额、交付范围、验收标准及退款条款。</span></label>
      </DemandActionForm> : <PreviewNote>正式支付渠道待开通，暂不可接受报价并下单。</PreviewNote>}
      <DemandActionForm endpoint={`/api/quotes/${quote.id}/reject`} label="拒绝报价" />
    </>}
  </section>;
}

export function StaffDemandView({ demand, viewer, offers, offerSearch }: {
  demand: StaffDemand; viewer: { id: string; role: string }; offers: Offer[]; offerSearch: string;
}) {
  const action = `/api/admin/demands/${demand.id}/action`;
  const open = demand.status !== "CLOSED" && demand.status !== "CONVERTED";
  const canHandle = open && demand.assignee && (demand.assignee.id === viewer.id || viewer.role === "ADMIN");
  const versions = demand.quote?.versions ?? [];
  const currentDraft = versions[0];
  return <div className="fulfillment-stack">
    <DemandSummary demand={demand} />
    <section className="form-panel"><h2>运营跟进</h2>
      <dl className="summary-list">
        <div><dt>负责人</dt><dd>{demand.assignee?.name ?? "待领取"}</dd></div>
        <div><dt>客户</dt><dd>{demand.buyer ? <TextLink href={`/admin/customers/${demand.buyer.id}`}>{demand.buyer.name}</TextLink> : "待关联"}{demand.buyer && !demand.confirmedAt && " · 待客户确认"}</dd></div>
        {demand.legalRef && <div><dt>线索来源依据</dt><dd>{demand.legalRef}</dd></div>}
        {demand.matchedOffer && <div><dt>已匹配</dt><dd>{demand.matchedOffer.supplier.name} · {demand.matchedOffer.label}
          {demand.matchedOffer.costCents !== null && ` · 预计 ${orderMoney(demand.matchedOffer.costCents)}`}
          {demand.matchedOffer.validUntil && ` · 截止 ${orderDate(demand.matchedOffer.validUntil)}`}</dd></div>}
      </dl>
      {open && !demand.assignee && <DemandActionForm endpoint={action} values={{ action: "claim" }} label="领取需求" primary />}
      {canHandle && <>
        {!demand.buyer && <DemandActionForm endpoint={action} values={{ action: "bind" }} label="关联客户">
          <label className="field"><span>客户账号标识</span><input name="buyerId" required maxLength={100} /></label>
        </DemandActionForm>}
        <details><summary>记录内部跟进</summary><DemandActionForm endpoint={action} values={{ action: "followup" }} label="记录内部跟进">
          <label className="field"><span>内部备注</span><textarea name="note" required minLength={2} maxLength={1000} /></label>
        </DemandActionForm></details>
        <details><summary>关闭需求</summary><DemandActionForm endpoint={action} values={{ action: "close" }} label="关闭需求">
          <label className="admin-check-row"><input type="checkbox" required /><span>确认关闭需求，未成交的报价会同时撤回。</span></label>
        </DemandActionForm></details>
      </>}
    </section>
    {canHandle && <details className="form-panel" open={!demand.matchedOffer || Boolean(offerSearch)}><summary>匹配供货方案</summary>
      <Search action={`/admin/demands/${demand.id}`} id="offer-search" label="搜索供货方案" name="offer" defaultValue={offerSearch} placeholder="搜索商品、供应商或方案" />
      {offers.length ? <DemandActionForm endpoint={action} values={{ action: "match" }} label="匹配供货方案">
        <label className="field"><span>供货方案</span><select name="offerId" required defaultValue={demand.matchedOffer?.id ?? ""}>
          <option value="">选择供货方案</option>
          {offers.map((offer) => <option key={offer.id} value={offer.id}>{offer.sku.product.name} · {offer.sku.name} · {offer.supplier.name} · {offer.label}</option>)}
        </select></label>
      </DemandActionForm> : <p>没有符合条件的供货方案。</p>}
    </details>}
    <section className="form-panel"><h2>报价版本</h2>
      {versions.length ? <ol className="fulfillment-timeline">{versions.map((version) => <li key={version.id}>
        <details open={version.id === currentDraft?.id}>
          <summary>{version.title} · 第 {version.number} 版 · {quoteStatuses[quoteState(version.status, version.expiresAt)]}</summary>
          <QuoteTerms quote={version} />
          <p>预计采购成本 {orderMoney(version.estimatedCostCents)} · {version.supplierName} · {version.offerLabel}</p>
          <Conversion order={version.order} staff />
          {canHandle && version.id === currentDraft?.id && <>
            {version.status === "DRAFT" && <DemandActionForm endpoint={`/api/admin/quotes/${version.id}/send`} label="发送报价" primary />}
            {(version.status === "DRAFT" || version.status === "SENT") &&
              <DemandActionForm endpoint={`/api/admin/quotes/${version.id}/withdraw`} label="撤回报价" />}
          </>}
        </details>
      </li>)}</ol> : <p>匹配供货方案后可以创建报价。</p>}
    </section>
    {canHandle && demand.confirmedAt && demand.matchedOffer && <details className="form-panel"><summary>创建报价草稿</summary>
      <p>创建新版本后，上一版本停止成交。客户仅能看到已发送的版本。</p>
      <DemandActionForm endpoint={`/api/admin/demands/${demand.id}/quote`} label="创建报价草稿" mode="quote" primary>
        <label className="field"><span>报价标题</span><input name="title" required minLength={2} maxLength={100} /></label>
        <label className="field"><span>交付范围</span><textarea name="scope" required minLength={2} maxLength={1500} /></label>
        <div className="field-row">
          <label className="field"><span>销售金额（元）</span><input name="amount" required inputMode="decimal" maxLength={12} /></label>
          <label className="field"><span>交付周期</span><input name="timing" required minLength={2} maxLength={200} /></label>
        </div>
        <label className="field"><span>验收标准</span><textarea name="acceptanceCriteria" required minLength={2} maxLength={1000} /></label>
        <label className="field"><span>使用限制</span><textarea name="limits" required minLength={2} maxLength={800} /></label>
        <label className="field"><span>退款条款</span><textarea name="refundTerms" required minLength={2} maxLength={1000} /></label>
        <div className="field-row">
          <label className="field"><span>退款条款版本</span><input name="refundPolicyVersion" required pattern="[A-Za-z0-9._\\-]{1,48}" /></label>
          <label className="field"><span>报价截止时间（北京时间）</span><input name="expiresAt" type="datetime-local" required /></label>
        </div>
      </DemandActionForm>
    </details>}
    <DemandTimeline events={demand.events} />
  </div>;
}

export function QuoteList({ result }: { result: Awaited<ReturnType<typeof listQuotes>> }) {
  const path = "/admin/quotes";
  const href = (page: number) => `${path}?${new URLSearchParams({ ...result.filters, page: String(page), q: result.q, status: result.status ?? "" })}`;
  return <div className="fulfillment-stack">
    <WorkNotice filters={result.filters} path={path} />
    <div className="admin-toolbar"><Search id="quote-search" label="搜索报价" action={path} defaultValue={result.q} placeholder="搜索报价标题或客户"
      extra={<><WorkInputs filters={result.filters} /><Options name="status" label="状态" labels={quoteStatuses} current={result.status} /></>} /></div>
    <p className="admin-count">共 {result.total} 个报价版本</p>
    {result.rows.length ? <div className="admin-table-scroll" tabIndex={0} role="region" aria-label="报价列表">
      <table className="admin-table"><thead><tr><th scope="col">报价</th><th scope="col">状态</th><th scope="col">截止时间</th><th scope="col">订单进度</th></tr></thead>
        <tbody>{result.rows.map((version) => <tr key={version.id}>
          <th scope="row"><Link href={`/admin/demands/${version.quote.demandId}`} className="text-link">{version.title} · 第 {version.number} 版</Link>
            <small>{orderMoney(version.amountCents)}</small></th>
          <td>{quoteStatuses[quoteState(version.status, version.expiresAt)]}</td><td>{orderDate(version.expiresAt)}</td>
          <td>{version.order ? <Conversion order={version.order} staff /> : "待成交"}</td>
        </tr>)}</tbody>
      </table>
    </div> : <StatePanel title="暂无符合条件的报价" description="可以修改搜索条件，或到需求管理查看供货匹配进度。" />}
    <Pagination page={result.page} pages={result.pages} href={href} />
  </div>;
}
