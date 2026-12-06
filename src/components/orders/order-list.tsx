import { WorkInputs, WorkNotice } from "@/components/admin/work-filter";
import Link from "next/link";
import { Pagination } from "@/components/market/pagination";
import { Search, StatePanel, TextLink } from "@/components/market/ui";
import { orderStates, orderStateLabels } from "@/lib/orders/state";
import type { listOrders } from "@/server/orders/read";
import { OrderStatusLabel, orderDate, orderMoney } from "./details";

export function OrderList({ list, staff = false }: { list: Awaited<ReturnType<typeof listOrders>>; staff?: boolean }) {
  const base = staff ? "/admin/orders" : "/account/orders";
  function href(page: number) {
    const query = new URLSearchParams(list.filters);
    if (list.q) query.set("q", list.q);
    if (list.state) query.set("status", list.state);
    if (page > 1) query.set("page", String(page));
    return query.size ? `${base}?${query}` : base;
  }

  return <>
    <WorkNotice filters={list.filters} path={base} />
    <div className="admin-toolbar">
      <Search id="order-search" action={base} defaultValue={list.q} placeholder="搜索订单号、商品或规格"
        extra={<><WorkInputs filters={list.filters} /><select className="admin-status-filter" name="status" defaultValue={list.state} aria-label="订单状态">
          <option value="">全部状态</option>
          {orderStates.map((state) => <option key={state} value={state}>{orderStateLabels[state]}</option>)}
        </select></>} />
    </div>
    <p className="admin-count">共 {list.total} 笔订单</p>
    {list.rows.length ? <>
      {!staff && <ul className="customer-records" aria-label="订单列表">{list.rows.map((order) => <li key={order.id}>
        <div className="customer-record-summary"><OrderStatusLabel state={order.state} /><strong>{orderMoney(order.totalCents)}</strong></div>
        <p><strong>{order.item?.productName}</strong>{order.item && <> · {order.item.skuName}</>}</p>
        <p className="field-hint transaction-number">{order.number}</p>
        <p className="field-hint">下单时间 {orderDate(order.createdAt)}</p>
        <TextLink href={`${base}/${order.id}`}>查看详情<span className="sr-only">：{order.number}</span></TextLink>
      </li>)}</ul>}
      <div className={`admin-table-scroll${staff ? "" : " customer-record-table"}`} role="region" aria-label="订单列表" tabIndex={0}>
      <table className="admin-table">
        <thead><tr><th scope="col">订单号 / 商品</th>{staff && <th scope="col">客户</th>}
          <th scope="col">总价</th><th scope="col">状态</th><th scope="col">下单时间</th><th scope="col">操作</th></tr></thead>
        <tbody>{list.rows.map((order) => <tr key={order.id}>
          <th scope="row">{order.number}<small>{order.item?.productName} · {order.item?.skuName}</small></th>
          {staff && <td>{order.buyer?.name}</td>}
          <td>{orderMoney(order.totalCents)}</td>
          <td><OrderStatusLabel state={order.state} /></td>
          <td>{orderDate(order.createdAt)}</td>
          <td><Link className="text-link" href={staff ? `${base}?id=${order.id}` : `${base}/${order.id}`}>查看详情</Link></td>
        </tr>)}</tbody>
      </table>
      </div>
    </> : <StatePanel title={list.q || list.state ? "没有符合条件的订单" : "暂无订单"}
      description={list.q || list.state ? "可以修改关键词或调整状态筛选。" : "订单创建后会显示在这里。"}
      action={list.q || list.state ? <TextLink href={base}>清除筛选</TextLink> : !staff ? <TextLink href="/market">浏览商品</TextLink> : undefined} />}
    <Pagination page={list.page} pages={list.pages} href={href} />
  </>;
}
