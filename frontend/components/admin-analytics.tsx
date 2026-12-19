"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, api, orderReference, rupees, statusLabel, type AnalyticsPeriod, type AnalyticsProduct, type AnalyticsReport, type Shop } from "@/lib/api";
import { Pending, Problem } from "./shared";

const periods: { id: AnalyticsPeriod; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "90d", label: "Last 90 days" },
  { id: "all", label: "All time" },
];
const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
const placedFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const number = new Intl.NumberFormat("en-IN");
const paymentLabels = { confirmed: "UPI confirmed", pending: "Awaiting UPI", unrecorded: "No payment recorded", no_charge: "No charge" };

export function AdminAnalytics({ shops, superAdmin, email }: { shops: Shop[]; superAdmin: boolean; email: string | null }) {
  const [period, setPeriod] = useState<AnalyticsPeriod>("30d");
  const [shopId, setShopId] = useState("");
  const selected = shops.find(shop => shop.id === shopId);
  const allShops = superAdmin && !selected;
  const report = useQuery({
    queryKey: ["analytics", email, period, selected?.id],
    queryFn: () => api<AnalyticsReport>(`/admin/analytics?${new URLSearchParams({ period, ...(selected ? { shop_id: selected.id } : {}) })}`),
    refetchInterval: 30000,
  });

  return <section className="analytics stack" aria-labelledby="analytics-heading">
    <header className="section-heading"><h2 id="analytics-heading">{allShops ? "Food court analytics" : `${selected?.name ?? shops[0]?.name ?? "Shop"} analytics`}</h2></header>
    <div className="analytics-filters">
      <label className="form-field">Period
        <select value={period} onChange={event => setPeriod(event.target.value as AnalyticsPeriod)}>
          {periods.map(option => <option value={option.id} key={option.id}>{option.label}</option>)}
        </select>
      </label>
      {superAdmin && <label className="form-field">Shop
        <select value={selected?.id ?? ""} onChange={event => setShopId(event.target.value)}>
          <option value="">All shops</option>
          {shops.map(shop => <option value={shop.id} key={shop.id}>{shop.name} · {shop.stall}</option>)}
        </select>
      </label>}
    </div>
    {report.isPending && <Pending label="Loading analytics…" />}
    {report.error && <Problem message={report.error instanceof ApiError && report.error.status === 404 && report.error.message === "Not Found"
      ? "This server is running an older version. Open the updated preview, or restart the backend from the current project."
      : report.error.message} retry={() => report.refetch()} />}
    {report.data && <>
      <AnalyticsSummary report={report.data} period={period} />
      <SalesTrend trend={report.data.trend} period={period} />
      {allShops && <ShopComparison shops={report.data.shops} selectShop={setShopId} />}
      <TopProducts sold={report.data.products} ordered={report.data.ordered_products ?? []} showShop={allShops} />
      <RecentOrders orders={report.data.recent} showShop={allShops} />
    </>}
  </section>;
}

function AnalyticsSummary({ report, period }: { report: AnalyticsReport; period: AnalyticsPeriod }) {
  const { totals } = report;
  const date = (value: string) => new Date(`${value}T00:00:00Z`);
  const range = report.start && report.start !== report.end ? dateFormat.formatRange(date(report.start), date(report.end))
    : dateFormat.format(date(report.end));
  const average = totals.paid_orders > 0 ? Math.round(totals.sales / totals.paid_orders) : 0;

  return <>
    <p className="analytics-dates">{period === "all" ? `Through ${range}` : range} · India time</p>
    <dl className="analytics-kpis">
      <div className="surface"><dt>Total orders</dt><dd><strong>{number.format(totals.orders)}</strong><small>{number.format(totals.completed)} completed</small></dd></div>
      <div className="surface analytics-kpi-sales"><dt>Confirmed sales</dt><dd><strong>{rupees(totals.sales)}</strong><small>{number.format(totals.paid_orders)} paid via UPI</small></dd></div>
      <div className="surface"><dt>Awaiting UPI</dt><dd><strong>{rupees(totals.pending_value)}</strong><small>{number.format(totals.pending_orders)} awaiting payment</small></dd></div>
      <div className="surface"><dt>Average paid order</dt><dd><strong>{rupees(average)}</strong></dd></div>
      <div className="surface"><dt>Order value</dt><dd><strong>{rupees(totals.order_value)}</strong><small>All orders after discounts</small></dd></div>
      <div className="surface"><dt>Items sold</dt><dd><strong>{number.format(totals.units_sold)}</strong><small>From confirmed payments</small></dd></div>
    </dl>
    <p className="analytics-note">Figures use the date the order was placed. Each shop ticket counts as one order. Confirmed sales reflect verified UPI payments after discounts.</p>
      {(totals.unrecorded_payment_orders > 0 || totals.paid_discounts > 0) && <div className="analytics-facts">
        {totals.unrecorded_payment_orders > 0 && <span>Orders without a recorded payment <strong>{number.format(totals.unrecorded_payment_orders)}</strong></span>}
      {totals.paid_discounts > 0 && <span>Discounts on paid orders <strong>{rupees(totals.paid_discounts)}</strong></span>}
    </div>}
  </>;
}

function SalesTrend({ trend, period }: { trend: AnalyticsReport["trend"]; period: AnalyticsPeriod }) {
  const [selectedMetric, setMetric] = useState<"sales" | "orders">();
  const metric = selectedMetric ?? (trend.some(point => point.sales > 0) ? "sales" : "orders");
  const format = metric === "sales" ? rupees : number.format;
  const peak = Math.max(0, ...trend.map(point => point[metric]));
  const title = metric === "sales" ? "Confirmed sales" : "Orders";
  const dateLabel = { today: "Four-hour blocks, India time", "7d": "By day", "30d": "Five-day blocks", "90d": "Ten-day blocks", all: "Last 12 months" }[period];

  return <section className="surface analytics-panel">
    <div className="analytics-section-heading"><h2>Trend</h2><p>{dateLabel}</p></div>
    <div className="analytics-toggle" role="group" aria-label="Trend metric">
      <button type="button" className="chip" aria-pressed={metric === "sales"} onClick={() => setMetric("sales")}>Sales</button>
      <button type="button" className="chip" aria-pressed={metric === "orders"} onClick={() => setMetric("orders")}>Orders</button>
    </div>
    {peak > 0 ? <>
      <div className="analytics-chart" aria-hidden="true">
        <span className="analytics-chart-limit">{format(peak)}</span>
        <div className="analytics-bars">{trend.map(point => <div key={point.label}>
          <span style={{ height: `${point[metric] / peak * 100}%` }} title={`${point.label} · ${format(point[metric])}`} />
        </div>)}</div>
        <div className="analytics-chart-labels"><span>{trend[0]?.label}</span><span>{trend.at(-1)?.label}</span></div>
      </div>
      <details className="analytics-chart-data">
        <summary>View {metric === "sales" ? "sales" : "order"} figures</summary>
        <table className="analytics-table"><thead><tr><th scope="col">Starting</th><th scope="col">{title}</th></tr></thead>
          <tbody>{trend.map(point => <tr key={point.label}><td>{point.label}</td><td>{format(point[metric])}</td></tr>)}</tbody>
        </table>
      </details>
    </> : <p>{metric === "sales" ? "No confirmed sales in this trend." : "No orders in this trend."}</p>}
  </section>;
}

function ShopComparison({ shops, selectShop }: { shops: AnalyticsReport["shops"]; selectShop: (id: string) => void }) {
  return <section className="surface analytics-panel">
    <div className="analytics-section-heading"><h2>Shop performance</h2><p>Choose a shop to view its report.</p></div>
    {shops.length ? <table className="analytics-table analytics-shop-table">
      <thead><tr><th scope="col">Shop</th><th scope="col">Orders</th><th scope="col">Sales</th></tr></thead>
      <tbody>{shops.map(shop => <tr key={shop.id}>
        <th scope="row"><button type="button" onClick={() => selectShop(shop.id)}>{shop.name}<small>Stand {shop.stall}</small></button></th>
        <td>{number.format(shop.orders)}</td><td>{rupees(shop.sales)}</td>
      </tr>)}</tbody>
    </table> : <p>No shops yet.</p>}
  </section>;
}

function TopProducts({ sold, ordered, showShop }: { sold: AnalyticsProduct[]; ordered: AnalyticsProduct[]; showShop: boolean }) {
  const [selected, setSelected] = useState<"sold" | "ordered">();
  const mode = selected ?? (sold.length ? "sold" : "ordered");
  const products = mode === "sold" ? sold : ordered;
  return <section className="surface analytics-panel">
    <div className="analytics-section-heading"><h2>{mode === "sold" ? "Top-selling products" : "Most ordered products"}</h2>
      <p>{mode === "sold" ? "Confirmed UPI orders only. Item values are before shop discounts."
              : "Includes orders awaiting payment and orders without a recorded payment. Item values are before shop discounts."}</p>
    </div>
    <div className="analytics-toggle" role="group" aria-label="Product ranking">
      <button type="button" className="chip" aria-pressed={mode === "ordered"} onClick={() => setSelected("ordered")}>Ordered</button>
      <button type="button" className="chip" aria-pressed={mode === "sold"} onClick={() => setSelected("sold")}>Sold</button>
    </div>
    {products.length ? <table className="analytics-table analytics-product-table">
      <thead><tr><th scope="col">Dish</th><th scope="col">Units</th><th scope="col">Item value</th></tr></thead>
      <tbody>{products.map(product => <tr key={`${product.shop_id}:${product.id}`}>
        <th scope="row">{product.name}{showShop && <small>{product.shop_name}</small>}</th>
        <td>{number.format(product.units)}</td><td>{rupees(product.subtotal)}</td>
      </tr>)}</tbody>
    </table> : <p>{mode === "sold" ? "Products appear here after their UPI payment is confirmed." : "No products ordered in this period."}</p>}
  </section>;
}

function RecentOrders({ orders, showShop }: { orders: AnalyticsReport["recent"]; showShop: boolean }) {
  return <section className="surface analytics-panel">
    <div className="analytics-section-heading"><h2>Recent orders</h2></div>
    {orders.length ? <ul className="analytics-orders">
      {orders.map(order => <li key={order.id}>
        <div><strong>#{orderReference(order.order_number, order.order_id)}</strong>
          {showShop && <small>{order.shop_name}</small>}
          <small>{placedFormat.format(new Date(order.placed_at))} · {statusLabel[order.status]}</small>
        </div>
        <div className="analytics-order-value"><strong>{rupees(order.total)}</strong>
          <span className={`status ${order.payment === "confirmed" ? "ready" : ""}`}>{paymentLabels[order.payment]}</span>
        </div>
      </li>)}
    </ul> : <p>No orders in this period.</p>}
  </section>;
}
