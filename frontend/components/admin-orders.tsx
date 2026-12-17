"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Banknote, Check, ClipboardList, PhoneCall, Smartphone, UserRound, Utensils } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { api, formatIndianPhone, rupees, statusLabel, telPhoneHref, type Dashboard, type Line, type Product, type ShopOrder, type Status } from "@/lib/api";
import { DishPhoto, Empty, Problem } from "./shared";
import { Button } from "./ui/button";

const nextStatus: Partial<Record<Status, { status: Status; label: string }>> = {
  received: { status: "accepted", label: "Accept order" },
  accepted: { status: "ready", label: "Mark ready" },
  ready: { status: "completed", label: "Confirm collection" },
};

export function OrderQueue({ dashboard, showShop }: { dashboard: Dashboard; showShop: boolean }) {
  const [filter, setFilter] = useState<"open" | "completed">("open");
  const products = useMemo(() => new Map(dashboard.products.map(product => [product.id, product])), [dashboard.products]);
  const active = dashboard.orders.filter(order => order.status !== "completed");
  const completed = dashboard.orders.filter(order => order.status === "completed");
  const orders = filter === "open" ? active : completed;

  return <div className="stack">
    <div className="order-filters" role="group" aria-label="Filter orders">
      <button type="button" aria-pressed={filter === "open"} onClick={() => setFilter("open")}>
        <span>In progress</span><strong>{active.length}</strong>
      </button>
      <button type="button" aria-pressed={filter === "completed"} onClick={() => setFilter("completed")}>
        <span>Completed</span><strong>{completed.length}</strong>
      </button>
    </div>
    {orders.length ? <div className="stack">{orders.map(order =>
      <Ticket key={order.id} order={order} products={products} showShop={showShop} />
    )}</div> : <Empty icon={<ClipboardList />} title={filter === "open" ? "No open orders" : "No completed orders"}
      body={filter === "open" ? "New orders appear here after checkout." : "Orders appear here after collection."} />}
  </div>;
}

function TicketDish({ item, product }: { item: Line; product?: Product }) {
  const src = product ? product.photo_url : item.photo_url;
  const [failedPhoto, setFailedPhoto] = useState<string>();

  return <li className="ticket-dish">
    <div className="ticket-photo">
      {src && src !== failedPhoto
        ? <DishPhoto src={src} onError={() => setFailedPhoto(src)} />
        : <span className="ticket-photo-placeholder" aria-label="No dish photo" role="img"><Utensils size={21} aria-hidden="true" /></span>}
    </div>
    <div className="ticket-dish-copy">
      <strong>{item.name}</strong>
      <span className="ticket-quantity">×{item.quantity}</span>
      {item.options.length > 0 && <small>{item.options.map(option => option.name).join(", ")}</small>}
      {item.note && <small className="ticket-note">{item.note}</small>}
    </div>
    <div className="ticket-price">
      <strong>{rupees(item.total)}</strong>
      {item.quantity > 1 && <small>{rupees(item.unit_price)} each</small>}
    </div>
  </li>;
}

function Ticket({ order, products, showShop }: {
  order: ShopOrder; products: ReadonlyMap<string, Product>; showShop: boolean;
}) {
  const client = useQueryClient();
  const headingId = useId();
  const [code, setCode] = useState("");
  const awaitingPayment = order.payment_status === "pending";
  const isUpi = order.payment_status === "pending" || order.payment_status === "confirmed";
  const orderTotal = order.subtotal - order.discount;
  const action = nextStatus[order.status];
  const customerPhone = formatIndianPhone(order.customer_phone);
  const callHref = telPhoneHref(order.customer_phone);
  const refresh = async (updated: ShopOrder) => {
    // Use the authoritative mutation result immediately; background reads refresh
    // other metrics without making the next order button wait on an extra request.
    await client.cancelQueries({ queryKey: ["dashboard"] });
    client.setQueriesData<Dashboard>({ queryKey: ["dashboard"] }, previous => previous ? {
      ...previous, orders: previous.orders.map(ticket => ticket.id === updated.id && Date.parse(updated.updated_at) >= Date.parse(ticket.updated_at) ? updated : ticket),
    } : previous);
    void client.invalidateQueries({ queryKey: ["dashboard"] });
    void client.invalidateQueries({ queryKey: ["analytics"] });
  };
  const update = useMutation({
    mutationFn: () => api<ShopOrder>(`/admin/orders/${order.id}`, "PATCH", { status: action?.status, pickup_code: code }),
    onSuccess: refresh,
  });
  const confirmUpi = useMutation({
    mutationFn: () => api<ShopOrder>(`/admin/orders/${order.id}/confirm-upi`, "POST"),
    onSuccess: refresh,
  });

  return <section className="surface ticket" aria-labelledby={headingId}>
    <header className="ticket-head">
      <div>
        <h2 id={headingId}>Order #{order.order_id.slice(0, 6).toUpperCase()}</h2>
        {showShop && <p>{order.shop_name} · Stand {order.stall}</p>}
      </div>
      <div className="ticket-badges">
        <span className={`ticket-pay-pill ${order.payment_status === "confirmed" ? "upi-paid" : isUpi ? "upi-pending" : "cash"}`}>
          {isUpi ? <Smartphone size={12} aria-hidden="true" /> : <Banknote size={12} aria-hidden="true" />}
          {order.payment_status === "confirmed" ? "Paid via UPI" : isUpi ? "UPI" : "Cash"}
        </span>
        <span className={`status ticket-status ${awaitingPayment ? "awaiting-payment" : order.status}`}>
          {awaitingPayment ? "Awaiting UPI payment" : statusLabel[order.status]}
        </span>
      </div>
    </header>
    {(order.customer_name || customerPhone) && (
      <div className="ticket-customer">
        <div className="ticket-customer-info">
          <span className="ticket-customer-icon"><UserRound size={15} aria-hidden="true" /></span>
          <div>
            <strong>{order.customer_name || "Customer"}</strong>
            {customerPhone && <small>{customerPhone}</small>}
          </div>
        </div>
        {callHref && (
          <a
            href={callHref}
            className="ticket-call-btn"
            aria-label={`Call ${order.customer_name || "customer"} at ${customerPhone}`}
          >
            <PhoneCall size={15} aria-hidden="true" />
            <span>Call</span>
          </a>
        )}
      </div>
    )}
    <ul className="ticket-dishes" aria-label="Ordered dishes">
      {order.items.map(item => <TicketDish key={item.id} item={item} product={products.get(item.product_id)} />)}
    </ul>
    <dl className="ticket-totals">
      {order.discount > 0 && <>
        <div><dt>Subtotal</dt><dd>{rupees(order.subtotal)}</dd></div>
        <div className="discount"><dt>Shop discount</dt><dd>−{rupees(order.discount)}</dd></div>
      </>}
      <div className="ticket-total"><dt>Order total</dt><dd>{rupees(orderTotal)}</dd></div>
    </dl>
    {order.payment_status === "confirmed" && <div className="ticket-paid">
      <Check size={16} aria-hidden="true" /><div><strong>UPI confirmed · {rupees(orderTotal)} paid via UPI</strong>
        {order.upi_bank_reference && <small>Bank reference {order.upi_bank_reference}</small>}
      </div>
    </div>}
    {order.payment_status === "not_required" && <div className="ticket-cash">
      <Banknote size={17} aria-hidden="true" />
      <div>
        <strong>Cash payment · {rupees(orderTotal)}</strong>
        <small>{order.status === "completed" ? "Paid in cash at counter" : "Collect in cash at counter"}</small>
      </div>
    </div>}
    {awaitingPayment && <form className="stack ticket-payment" onSubmit={event => { event.preventDefault(); confirmUpi.mutate(); }}>
      <div className="group-title">
        <h3>Verify UPI payment</h3>
        <span className="ticket-pay-pill upi-pending"><Smartphone size={12} aria-hidden="true" /> {rupees(orderTotal)} via UPI</span>
      </div>
      <p>Match the credited amount to the order total and check these details in your bank or merchant app.</p>
      <dl className="ticket-payment-details">
        <div><dt>Receiving UPI ID</dt><dd>{order.upi_payee}</dd></div>
        <div><dt>Payment note</dt><dd>{order.id.slice(0, 8).toUpperCase()}</dd></div>
      </dl>
      {confirmUpi.error && <Problem message={confirmUpi.error.message} />}
      <Button type="submit" disabled={confirmUpi.isPending}>{confirmUpi.isPending ? "Confirming…" : "Confirm UPI & accept order"}</Button>
    </form>}
    {action && !awaitingPayment && <form className="stack" onSubmit={event => { event.preventDefault(); update.mutate(); }}>
      {action.status === "completed" && <label className="form-field">Collection code
        <input required pattern="[0-9]{4}" minLength={4} maxLength={4} inputMode="numeric" autoComplete="off"
          placeholder="4-digit code" value={code} onChange={event => setCode(event.target.value.replace(/[^0-9]/g, "").slice(0, 4))} />
      </label>}
      {update.error && <Problem message={update.error.message} />}
      <Button type="submit" disabled={update.isPending}>{update.isPending ? "Updating…" : action.label}</Button>
    </form>}
  </section>;
}
