import { WorkInputs, WorkNotice } from "@/components/admin/work-filter";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { Pagination } from "@/components/market/pagination";
import { PreviewNote, Search, StatePanel, TextLink } from "@/components/market/ui";
import { orderDate, orderMoney } from "@/components/orders/details";
import { refundLabels, refundReasonLabels, supportLabels, ticketLabels } from "@/lib/aftercare/labels";
import type { listSupport, supportDetail } from "@/server/aftercare/read";
import { TicketActionForm, TicketReplyForm, WithdrawRefundForm } from "./forms";

export function TicketList({ result, staff }: { result: Awaited<ReturnType<typeof listSupport>>; staff: boolean }) {
  const path = staff ? "/admin/support" : "/account/support";
  const href = (page: number) => `${path}?${new URLSearchParams({ ...result.filters, page: String(page), q: result.q, status: result.status ?? "" })}`;
  return <div className="fulfillment-stack">
    <WorkNotice filters={result.filters} path={path} />
    <div className="admin-toolbar"><Search id="ticket-search" action={path} defaultValue={result.q} placeholder="搜索工单标题或订单号"
      extra={<><WorkInputs filters={result.filters} /><select name="status" aria-label="工单状态" className="admin-status-filter" defaultValue={result.status ?? ""}>
        <option value="">全部状态</option>
        {Object.entries(ticketLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></>} /></div>
    <p className="admin-count">共 {result.total} 张工单</p>
    {result.rows.length ? <div className="admin-table-scroll" tabIndex={0} role="region" aria-label="售后工单">
      <table className="admin-table"><thead><tr><th scope="col">工单与订单</th><th scope="col">类型</th>
        <th scope="col">处理状态</th><th scope="col">更新时间</th></tr></thead>
        <tbody>{result.rows.map((row) => <tr key={row.id}>
          <th scope="row"><Link href={`${path}/${row.id}`} className="text-link">{row.subject}</Link><small>{row.order.number}</small></th>
          <td>{supportLabels[row.kind]}{row.refund?.simulated && <small>开发模拟</small>}</td>
          <td>{ticketLabels[row.status]}{row.refund && <small>{refundLabels[row.refund.status]}</small>}
            {staff && row.assigned && <small>处理人 · {row.assigned.name}</small>}</td>
          <td>{orderDate(row.updatedAt)}</td>
        </tr>)}</tbody>
      </table>
    </div> : <StatePanel title="暂无工单" description="已提交的售后工单会显示在这里。" />}
    <Pagination page={result.page} pages={result.pages} href={href} />
  </div>;
}

type Ticket = NonNullable<Awaited<ReturnType<typeof supportDetail>>>;
export function TicketContent({ ticket, staff, writable = false, canHandle = false }: {
  ticket: Ticket; staff: boolean; writable?: boolean; canHandle?: boolean;
}) {
  const { refund } = ticket;
  const orderLink = staff ? `/admin/orders?id=${ticket.order.id}` : `/account/orders/${ticket.order.id}`;
  return <div className="fulfillment-stack">
    <section className="form-panel"><h2>{ticket.subject}</h2>
      <dl className="summary-list">
        <div><dt>关联订单</dt><dd><TextLink href={orderLink}>{ticket.order.number}</TextLink></dd></div>
        <div><dt>售后类型</dt><dd>{supportLabels[ticket.kind]}</dd></div>
        <div><dt>工单状态</dt><dd>{ticketLabels[ticket.status]}</dd></div>
        <div><dt>提交时间</dt><dd>{orderDate(ticket.createdAt)}</dd></div>
      </dl>
      <div className="order-actions">
        {writable && ticket.status === "OPEN" && <TicketActionForm id={ticket.id} action="claim" label="领取工单" staff />}
        {canHandle && ticket.status === "IN_PROGRESS" && <TicketActionForm id={ticket.id} action="resolve" label="标为已解决" staff />}
        {canHandle && ["IN_PROGRESS", "RESOLVED"].includes(ticket.status) && <TicketActionForm id={ticket.id} action="close" label="关闭工单" staff />}
        {!staff && ticket.status === "RESOLVED" && <TicketActionForm id={ticket.id} action="reopen" label="重新打开工单" />}
      </div>
    </section>
    {refund && <section className="form-panel"><h2>退款进度</h2>
      {refund.simulated && <PreviewNote>开发模拟 · 无实际退款。</PreviewNote>}
      <dl className="summary-list">
        <div><dt>整单退款金额</dt><dd>{refund.amountCents === null ? "原实收待核查" : `${orderMoney(refund.amountCents)} CNY`}</dd></div>
        <div><dt>退款原因</dt><dd>{refundReasonLabels[refund.reason] ?? "其他"}</dd></div>
        <div><dt>退款状态</dt><dd>{refundLabels[refund.status]}</dd></div>
      </dl>
      <ol className="fulfillment-timeline">{refund.events.map((event) => <li key={event.id}>
        <strong>{event.status && refundLabels[event.status]}</strong><p>{orderDate(event.createdAt)}</p>
        {event.publicNote && <p className="aftercare-thread">{event.publicNote}</p>}
      </li>)}</ol>
      {staff && <TextLink href={`/admin/refunds/${refund.id}`}>查看退款处理</TextLink>}
      {!staff && (refund.status === "REQUESTED" || refund.status === "APPROVED") && <WithdrawRefundForm id={refund.id} />}
    </section>}
    {(ticket.messages.length > 0 || !staff || writable) && <section className="form-panel"><h2>工单消息</h2>
      <ol className="fulfillment-timeline">{ticket.messages.map((message) => <li key={message.id}>
        <strong>{message.fromBuyer ? "客户" : "售后运营"}</strong><p>{orderDate(message.createdAt)}</p><p className="aftercare-thread">{message.body}</p>
      </li>)}</ol>
      {((!staff && ["OPEN", "IN_PROGRESS"].includes(ticket.status)) || (canHandle && ticket.status === "IN_PROGRESS")) &&
        <TicketReplyForm id={ticket.id} requestKey={randomUUID()} staff={staff} />}
    </section>}
    <section className="form-panel"><h2>工单时间线</h2>
      <ol className="fulfillment-timeline">{ticket.events.map((event) => <li key={event.id}>{ticketLabels[event.status]} · {orderDate(event.createdAt)}</li>)}</ol>
    </section>
  </div>;
}
