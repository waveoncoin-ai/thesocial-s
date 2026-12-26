"use client";

import { Field, FieldLabel } from "@ui-sdk/react/field";
import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Banknote, CheckCircle2, ChevronDown, Mail, MapPin, Minus, Phone, Plus, ReceiptText, ShoppingBag, Smartphone, User as UserIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, formatIndianPhone, indianDigits, orderReference, orderPlacedAt, rupees, statusLabel, type CartGroup, type Menu, type Order, type User } from "@/lib/api";
import { customerOrderScope, orderDetailKey, orderHistoryKey, setSessionUser, useCart, useOrderHistory, useUpdateCartQuantity, useUser } from "@/lib/queries";
import { navigateStorefront } from "@/lib/storefront-navigation";
import { LEGAL_VERSION, legalPayload } from "@/lib/legal";
import { WindowedList } from "./windowed-list";
import { LegalCheckbox, LegalConsentPanel } from "./legal";
import { broadcastCartChange, useCartClient } from "./cart-provider";
import { Checkbox } from "./liquid-glass/controls/Checkbox";
import { GlassInput, GlassInputError } from "./liquid-glass/glass-input";
import { followGlass } from "./liquid-glass/glass-layer";
import { Empty, FoodPhoto, PageTitle, Pending, Problem } from "./shared";
import { Button } from "./ui/button";
import { PaletteGlassButton } from "./ui/palette-glass-button";
import { UpiPayment } from "./upi-payment";
import { useRealtimeConnected } from "./realtime-provider";

function PriceBreakdown({ cart }: { cart: CartGroup }) {
  return <dl className="totals">
    <div><dt>Items subtotal ({cart.count} {cart.count === 1 ? "item" : "items"})</dt><dd>{rupees(cart.subtotal)}</dd></div>
    {cart.discount > 0 && <div className="discount"><dt>Shop offers</dt><dd>-{rupees(cart.discount)}</dd></div>}
    <div className="total"><dt>Shop total</dt><dd>{rupees(cart.total)}</dd></div>
  </dl>;
}

export function CartScreen({ shopId }: { shopId?: string }) {
  const cart = useCart();
  const update = useUpdateCartQuantity();
  const [expandedShops, setExpandedShops] = useState<Record<string, boolean>>(() => (shopId ? { [shopId]: true } : {}));
  const groups = cart.preview?.groups.filter(group => !shopId || group.shop.id === shopId) ?? [];
  const menus = useQueries({
    queries: groups.map(group => ({
      queryKey: ["shop", group.shop.id],
      queryFn: () => api<Menu>(`/shops/${encodeURIComponent(group.shop.id)}`),
      enabled: group.items.some(line => line.photo_url === undefined),
      staleTime: 60_000,
    })),
  });
  const toggleShop = (id: string) => {
    setExpandedShops(prev => ({ ...prev, [id]: !(shopId === id ? (prev[id] ?? true) : Boolean(prev[id])) }));
  };
  if (cart.isPending && !cart.preview) return <Pending label="Loading your cart…" />;
  if (cart.error && !cart.isAdding) return <Problem message={cart.error.message} retry={() => cart.refetch()} />;
  const selected = shopId ? groups[0] : undefined;
  return <>
    <PageTitle title={selected ? `${selected.shop.name} cart` : "Your shop carts"} back={shopId ? "/cart" : undefined} />
    {!groups.length ? <Empty icon={<ShoppingBag />} title="This cart is empty" body="Add a dish to get started."
      href={shopId ? `/shops/${encodeURIComponent(shopId)}` : "/shops"} action={shopId ? "Visit shop" : "Explore shops"} /> : <>
      <div className="stack">
        {groups.map((group, groupIndex) => {
          const shopMenu = menus[groupIndex]?.data;
          const isOpen = shopId === group.shop.id ? (expandedShops[group.shop.id] ?? true) : Boolean(expandedShops[group.shop.id]);
          const panelId = `cart-items-${group.shop.id}`;
          return (
            <section key={group.shop.id} className={`surface cart-shop-card ${isOpen ? "is-open" : ""}`} aria-labelledby={`cart-shop-${group.shop.id}`}>
              <button
                type="button"
                className="cart-shop-toggle"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => toggleShop(group.shop.id)}
              >
                <span className="cart-shop-meta">
                  <span id={`cart-shop-${group.shop.id}`} className="cart-shop-name">{group.shop.name}</span>
                  <span className="cart-stand-pill">Stand {group.shop.stall}</span>
                </span>
                <span className="cart-shop-summary">
                  <strong className="cart-shop-total">{rupees(group.total)}</strong>
                  <span className="cart-shop-chevron" aria-hidden="true"><ChevronDown size={18} /></span>
                </span>
              </button>
              {isOpen && (
                <div id={panelId} className="cart-shop-panel">
                  {group.items.map(line => {
                    const productPhoto = line.photo_url ?? shopMenu?.products.find(p => p.id === line.product_id)?.photo_url;
                    return (
                      <div className="cart-line" key={line.id}>
                        <div className="cart-item-left">
                          <div className="cart-item-thumb">
                            {productPhoto ? (
                              <img src={productPhoto} alt={line.name} loading="lazy" decoding="async" />
                            ) : (
                              <FoodPhoto food={group.shop.photo} className="cart-item-fallback" />
                            )}
                          </div>
                          <div className="cart-item-copy">
                            <strong className="cart-item-name">{line.name}</strong>
                            {!!line.options.length && <p className="cart-item-meta">{line.options.map(o => o.name).join(", ")}</p>}
                            {line.note && <p className="cart-item-meta">{line.note}</p>}
                            {!line.available && <p className="unavailable">Currently unavailable</p>}
                            <span className="cart-item-price">{rupees(line.total)}</span>
                          </div>
                        </div>
                        <div className="cart-item-right">
                          <div className="stepper" aria-label={`Quantity for ${line.name}`}>
                            <button type="button" onClick={() => update.mutate(group.shop, line, -1)}
                              aria-label={line.quantity === 1 ? `Remove ${line.name}` : `Decrease ${line.name} quantity`}>
                              <Minus size={15} />
                            </button>
                            <span>{line.quantity}</span>
                            <button type="button" disabled={!line.available || line.quantity >= 20}
                              onClick={() => update.mutate(group.shop, line, 1)} aria-label={`Increase ${line.name} quantity`}><Plus size={15} /></button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  <PriceBreakdown cart={group} />
                </div>
              )}
              <div className="cart-shop-checkout">
                {group.ready ? <PaletteGlassButton asChild className="wide" icon={<ArrowRight size={18} aria-hidden="true" />}>
                  <Link href={`/checkout?shop=${encodeURIComponent(group.shop.id)}`}>{`Checkout ${group.shop.name}`}</Link>
                </PaletteGlassButton> : <p className="unavailable">Remove unavailable items in this cart to check out.</p>}
              </div>
            </section>
          );
        })}
      </div>
    </>}
  </>;
}

function normalizeTypedPhone(raw: string): string {
  const withoutPrefix = raw.trim().replace(/^\+?91(?=[\s\-()]*\d{10}\b)/, "");
  return withoutPrefix.replace(/\D/g, "").slice(0, 10);
}

export function CustomerLogin({ destination }: { destination: string }) {
  const client = useQueryClient();
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [acceptedLegal, setAcceptedLegal] = useState(false);
  const [nameMissing, setNameMissing] = useState(false);
  const [phoneMissing, setPhoneMissing] = useState(false);
  const [phoneMismatch, setPhoneMismatch] = useState(false);
  const [missing, setMissing] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [codeMissing, setCodeMissing] = useState(false);
  const [codeMismatch, setCodeMismatch] = useState(false);
  const identity = {
    email: email.trim(),
    name: fullName.trim(),
    phone: phone.length === 10 ? `+91${phone}` : phone,
    ...legalPayload(acceptedLegal),
  };
  const phoneInvalid = phoneMissing || phoneMismatch;
  const emailInvalid = missing || mismatch;
  const room = sent ? codeMissing || codeMismatch : emailInvalid;
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (slot.current) followGlass(slot.current);
  }, [room, nameMissing, phoneInvalid]);

  useEffect(() => {
    try {
      const savedName = localStorage.getItem("tiffin-customer-name");
      if (savedName) setFullName(savedName);
      const savedPhone = localStorage.getItem("tiffin-customer-phone");
      const digits = indianDigits(savedPhone);
      if (digits) setPhone(digits);
    } catch { /* Ignore storage restrictions. */ }
  }, []);

  const persistProfile = () => {
    try {
      if (fullName.trim()) localStorage.setItem("tiffin-customer-name", fullName.trim());
      if (phone.length === 10) localStorage.setItem("tiffin-customer-phone", `+91${phone}`);
    } catch { /* Ignore storage restrictions. */ }
  };

  const send = useMutation({
    mutationFn: () => api<{ expires_in: number }>("/auth/email-code", "POST", identity),
    onSuccess: () => {
      persistProfile();
      setSent(true);
    },
  });
  const verify = useMutation({
    mutationFn: () => api<User>("/auth/email-code/verify", "POST", { ...identity, code }),
    onSuccess: async user => {
      persistProfile();
      await setSessionUser(client, user);
      window.history.replaceState(null, "", destination);
      window.scrollTo(0, 0);
    },
  });
  const submitting = send.isPending || verify.isPending;
  return <section className="auth-panel surface">
    <span className="empty-icon"><Mail size={26} /></span>
    <h1>{sent ? "Enter the code" : "Sign in to order"}</h1>
    <p>{sent ? `Enter the six-digit code sent to ${identity.email}${formatIndianPhone(identity.phone) ? ` (${formatIndianPhone(identity.phone)})` : ""}.` : "Enter your name, +91 mobile number, and email to verify and track your orders."}</p>
    <form className="stack glass-auth-form" onSubmit={(event: FormEvent) => {
      event.preventDefault();
      if (submitting || !acceptedLegal) return;
      if (sent) verify.mutate();
      else send.mutate();
    }}>
      {sent ? (
        <Field name="code" className="glass-field relative">
          <FieldLabel className="glass-field-label">Verification code</FieldLabel>
          <GlassInput
            size="lg"
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            disabled={submitting}
            maxLength={6}
            pattern="[0-9]{6}"
            placeholder="Six-digit code"
            clearLabel="Clear verification code"
            value={code}
            onValueChange={next => setCode(next.replace(/\D/g, ""))}
            className="w-full"
          />
          <div className="glass-error-slot">
            <GlassInputError match="valueMissing" onShownChange={setCodeMissing}>Enter the verification code.</GlassInputError>
            <GlassInputError match="patternMismatch" onShownChange={setCodeMismatch}>Enter all 6 digits.</GlassInputError>
          </div>
        </Field>
      ) : (
        <>
          <Field name="fullName" className={`glass-field relative${nameMissing ? " pb-9" : ""}`}>
            <FieldLabel className="glass-field-label">Full Name</FieldLabel>
            <GlassInput
              size="lg"
              type="text"
              autoComplete="name"
              disabled={submitting}
              maxLength={100}
              required
              placeholder="Your full name"
              clearLabel="Clear full name"
              start={<UserIcon size={17} aria-hidden="true" />}
              value={fullName}
              onValueChange={setFullName}
              className="w-full"
            />
            <div className="glass-error-slot">
              <GlassInputError match="valueMissing" onShownChange={setNameMissing}>Enter your full name.</GlassInputError>
            </div>
          </Field>
          <Field name="phone" className={`glass-field relative${phoneInvalid ? " pb-9" : ""}`}>
            <FieldLabel className="glass-field-label">Phone number</FieldLabel>
            <GlassInput
              size="lg"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              disabled={submitting}
              maxLength={10}
              pattern="[0-9]{10}"
              required
              start={<span className="glass-phone-prefix"><Phone size={15} aria-hidden="true" /><span>+91</span></span>}
              placeholder="10-digit mobile number"
              clearLabel="Clear phone number"
              value={phone}
              onValueChange={next => setPhone(normalizeTypedPhone(next))}
              className="w-full"
            />
            <div className="glass-error-slot">
              <GlassInputError match="valueMissing" onShownChange={setPhoneMissing}>Enter your 10-digit mobile number.</GlassInputError>
              <GlassInputError match="patternMismatch" onShownChange={setPhoneMismatch}>Enter all 10 digits.</GlassInputError>
            </div>
          </Field>
          <Field name="email" className="glass-field relative">
            <FieldLabel className="glass-field-label">Email address</FieldLabel>
            <GlassInput
              size="lg"
              type="email"
              inputMode="email"
              autoComplete="email"
              disabled={submitting}
              maxLength={180}
              required
              start={<Mail size={17} aria-hidden="true" />}
              placeholder="you@example.com"
              clearLabel="Clear email address"
              value={email}
              onValueChange={setEmail}
              className="w-full"
            />
            <div className="glass-error-slot">
              <GlassInputError match="valueMissing" onShownChange={setMissing}>Enter your email address.</GlassInputError>
              <GlassInputError match="typeMismatch" onShownChange={setMismatch}>Enter a valid email address.</GlassInputError>
            </div>
          </Field>
        </>
      )}
      {!sent && <LegalCheckbox checked={acceptedLegal} onChange={setAcceptedLegal} disabled={submitting} />}
      {(verify.error || send.error) && <Problem message={(verify.error || send.error)?.message ?? ""} />}
      <div
        ref={slot}
        className={`transition-transform duration-[250ms] ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none ${room ? "translate-y-11" : ""}`}
      >
        <PaletteGlassButton
          type="submit"
          lightweight
          className="glass-auth-submit wide"
          disabled={submitting || !acceptedLegal}
          aria-busy={submitting}
        >
          {sent
            ? (verify.isPending ? "Verifying…" : "Verify and continue")
            : (send.isPending ? "Sending code…" : "Send verification code")}
        </PaletteGlassButton>
      </div>
      {sent && <div className="secondary-actions">
        <Button type="button" variant="ghost" onClick={() => { setSent(false); setCode(""); setAcceptedLegal(false); verify.reset(); send.reset(); }} disabled={submitting}>Change email</Button>
        <Button type="button" variant="ghost" onClick={() => send.mutate()} disabled={submitting}>
          {send.isPending ? "Sending code…" : "Resend code"}
        </Button>
      </div>}
    </form>
  </section>;
}

function checkoutKey(cart: CartGroup, method: "cash" | "upi") {
  const storageKey = `tiffin-checkout-key:${cart.shop.id}:${method}`;
  const signature = [cart.total, ...cart.items.map(line => `${line.id}:${line.quantity}`)].join("|");
  const cached = sessionStorage.getItem(storageKey);
  if (cached?.startsWith(signature + "=")) return cached.slice(signature.length + 1);
  const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), part => part.toString(16).padStart(2, "0")).join("");
  sessionStorage.setItem(storageKey, `${signature}=${key}`);
  return key;
}

export function Checkout({ shopId }: { shopId?: string }) {
  const client = useQueryClient();
  const cartClient = useCartClient();
  const cart = useCart();
  const user = useUser();
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "upi">("cash");
  const pay = useMutation({
    scope: { id: "cart" },
    mutationFn: ({ group: value, method }: { group: CartGroup; method: "cash" | "upi" }) =>
      api<Order>(`/checkout/shops/${encodeURIComponent(value.shop.id)}`, "POST", {
        key: checkoutKey(value, method), expected_total: value.total, method,
      }),
    onError: error => { void cart.refetch(); if (error instanceof ApiError && error.status === 428) void client.invalidateQueries({ queryKey: ["user"] }); },
    onSuccess: (order, { method }) => {
      if (customerOrderScope(user.data)) {
        client.setQueryData(orderDetailKey(user.data, order.id), order);
        // A successful checkout is an authoritative new order; insert it into
        // an already-loaded history rather than waiting for a second read.
        client.setQueryData<Order[]>(orderHistoryKey(user.data), previous => previous
          ? [order, ...previous.filter(item => item.id !== order.id)].slice(0, 50) : undefined);
      }
      // The storefront reads its route from the URL. No server navigation is
      // needed after checkout: the private cache already holds the saved order.
      const destination = method === "upi" && order.shops.some(shop => shop.payment_status === "pending")
        ? `/checkout?pay=${encodeURIComponent(order.id)}` : `/orders/${encodeURIComponent(order.id)}`;
      window.history.replaceState(null, "", destination);
      window.scrollTo(0, 0);
      broadcastCartChange();
      void cartClient.invalidateQueries({ queryKey: ["cart"] });
      void client.invalidateQueries({ queryKey: ["orders"] });
    },
  }, cartClient);
  if ((pay.isPending || pay.isSuccess) && pay.variables?.method === "upi" && pay.variables.group.total > 0) {
    // Immediate feedback, without a payable QR before the order is saved.
    return <>
      <PageTitle title="Pay via UPI" />
      <section className="surface stack upi-card" aria-busy="true">
        <h2>{pay.variables.group.shop.name}</h2>
        <Pending label="Preparing your secure payment." />
      </section>
    </>;
  }
  if (cart.isAdding || cart.isSyncing) return <Pending label="Saving your cart…" />;
  if (cart.isPending || user.isPending) return <Pending />;
  if (cart.error || user.error) return <Problem message={(cart.error || user.error)?.message ?? ""} retry={() => { void cart.refetch(); void user.refetch(); }} />;
  if (pay.isSuccess) return <Pending label="Opening your order…" />;
  if (!cart.data.count) return <Empty icon={<ShoppingBag />} title="Your cart is empty" body="Add food before checking out." href="/shops" action="Browse shops" />;
  const group = shopId ? cart.data.groups.find(candidate => candidate.shop.id === shopId)
    : cart.data.groups.length === 1 ? cart.data.groups[0] : undefined;
  if (!group) return <Empty icon={<ShoppingBag />} title={shopId ? "This shop cart is empty" : "Choose a shop cart"}
    body="Open a shop cart to check out." href="/cart" action="View shop carts" />;
  const shopQuery = `?shop=${encodeURIComponent(group.shop.id)}`;
  if (user.data?.role !== "customer") return <CustomerLogin destination={`/checkout${shopQuery}`} />;
  if (user.data.legal_version !== LEGAL_VERSION || !user.data.legal_accepted_at) return <>
    <PageTitle title={group.shop.name} eyebrow="SHOP CHECKOUT" back={`/cart${shopQuery}`} />
    <LegalConsentPanel user={user.data} />
  </>;
  const missingUpi = paymentMethod === "upi" && group.total > 0 && !group.shop.upi_enabled;
  const checkoutError = pay.error instanceof ApiError && pay.error.status === 404 && pay.error.message === "Not Found"
    ? "Shop checkout needs the latest server update. Please refresh after the server is updated."
    : pay.error?.message;
  return <>
    <PageTitle title={group.shop.name} eyebrow="SHOP CHECKOUT" back={`/cart${shopQuery}`} />
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      if (pay.isPending || !group.ready || missingUpi) return;
      pay.mutate({ group, method: paymentMethod });
    }}>
      <section className="surface details">
        {user.data.email ? <Mail size={22} /> : <Smartphone size={22} />}
        <div>
          <h2>Signed in as{user.data.name ? ` · ${user.data.name}` : ""}</h2>
          <p>{[formatIndianPhone(user.data.phone), user.data.email].filter(Boolean).join(" · ")}</p>
        </div>
      </section>
      {group.total > 0 && (
        <section className="surface checkout-payment" role="radiogroup" aria-label="How are you paying?">
          <h2>How are you paying?</h2>
          <div
            className={`payment-option ${paymentMethod === "cash" ? "selected" : ""}`}
            onClick={() => setPaymentMethod("cash")}
          >
            <Checkbox
              shape="circle"
              size="lg"
              theme="light"
              checked={paymentMethod === "cash"}
              onChange={() => setPaymentMethod("cash")}
              label="Cash"
              description="Pay at the counter"
            />
          </div>
          <div
            className={`payment-option ${paymentMethod === "upi" ? "selected" : ""}`}
            onClick={() => setPaymentMethod("upi")}
          >
            <Checkbox
              shape="circle"
              size="lg"
              theme="light"
              checked={paymentMethod === "upi"}
              onChange={() => setPaymentMethod("upi")}
              label="UPI"
              description={group.shop.upi_enabled ? "Pay with UPI app or scan QR" : "UPI unavailable for this kitchen — use Cash"}
            />
          </div>
        </section>
      )}
      <PriceBreakdown cart={group} />
      {!group.ready && <Problem message="Remove unavailable items in this cart to check out." />}
      {checkoutError && <Problem message={checkoutError} />}
      {missingUpi && <Problem message={`UPI is not set up for ${group.shop.name}. Select Cash to place your order.`} />}
      <PaletteGlassButton
        type="submit"
        className="wide"
        icon={paymentMethod === "upi" && group.total > 0 ? <Smartphone size={19} aria-hidden="true" /> : <Banknote size={19} aria-hidden="true" />}
        iconPosition="start"
        disabled={pay.isPending || !group.ready || missingUpi}
      >
        {pay.isPending
          ? paymentMethod === "upi" && group.total > 0 ? "Preparing payment…" : "Placing order…"
          : group.total > 0
            ? paymentMethod === "upi" ? "Place order and get UPI QR" : "Place order · Pay Cash"
            : "Place order"}
      </PaletteGlassButton>
    </form>
  </>;
}

function OrderCard({ order }: { order: Order }) {
  const totalQty = order.shops.reduce((sum, shop) => sum + shop.items.reduce((s, line) => s + line.quantity, 0), 0);
  const summary = order.shops.flatMap(shop => shop.items.map(line => `${line.quantity}× ${line.name}`)).join(", ");
  return <Link href={`/orders/${order.id}`} prefetch={false}
    onNavigate={event => navigateStorefront(event, `/orders/${order.id}`)} className="surface order-card">
    <span className="order-icon"><ReceiptText size={22} /></span>
    <span className="order-card-body">
      <strong>Order #{orderReference(order.order_number, order.id)}</strong>
      {order.shops.some(shop => shop.payment_status === "pending") && <small>UPI payment pending</small>}
      <small>{order.shops.map(shop => shop.shop_name).join(" · ")} · {orderPlacedAt(order.created_at)}</small>
      <small className="order-card-items">{totalQty} {totalQty === 1 ? "item" : "items"} · {summary}</small>
    </span>
    <span className="order-card-bill">
      <small>Bill</small>
      <strong>{rupees(order.total)}</strong>
    </span>
  </Link>;
}

export function Orders({ id, paymentView = false }: { id?: string; paymentView?: boolean }) {
  return id ? <OrderDetails id={id} paymentView={paymentView} /> : <OrderHistory />;
}

function PagedHistory({ user, recent }: { user: User; recent: Order[] }) {
  const before = recent[recent.length - 1].id;
  const older = useInfiniteQuery({
    queryKey: [...orderHistoryKey(user), "older", before],
    initialPageParam: before,
    queryFn: ({ pageParam, signal }) => api<Order[]>(`/orders?size=20&before=${encodeURIComponent(pageParam)}`, "GET", undefined, signal),
    getNextPageParam: page => page.length === 20 ? page[19].id : undefined,
    enabled: false,
  });
  const denied = older.error instanceof ApiError && [401, 403].includes(older.error.status);
  return <>
    {!denied && <WindowedList items={recent.concat(older.data?.pages.flat() ?? [])} estimate={115}>
      {order => <OrderCard key={order.id} order={order} />}
    </WindowedList>}
    {older.error && <Problem message={older.error.message} retry={denied ? undefined : () => void older.fetchNextPage({ cancelRefetch: false })} />}
    {!older.error && (!older.data || older.hasNextPage) && <Button variant="outline" disabled={older.isFetching}
      onClick={() => void older.fetchNextPage({ cancelRefetch: false })}>{older.isFetching ? "Loading…" : "Load older orders"}</Button>}
    {older.data && !older.hasNextPage && <p className="subtle">You’ve reached your first order.</p>}
  </>;
}

function OrderHistory() {
  const user = useUser();
  const live = useRealtimeConnected();
  const history = useOrderHistory(user.data, live ? 30_000 : 10_000);
  if (user.error) return <Problem message={user.error.message} retry={() => user.refetch()} />;
  if (!user.isPending && user.data?.role !== "customer") return <CustomerLogin destination="/orders" />;
  const denied = history.error instanceof ApiError && [401, 403].includes(history.error.status);
  return <>
    <PageTitle title="Your orders" />
    {denied || (history.error && !history.data) ? <Problem message={history.error!.message} retry={() => { void user.refetch(); void history.refetch(); }} />
      : user.isPending || history.isPending ? <div className="stack order-history-loading" role="status" aria-label="Loading your orders">
          {[0, 1, 2].map(index => <div key={index} className="surface order-card order-card-skeleton" aria-hidden="true"><span /><span /><span /></div>)}
        </div>
      : history.data?.length ? <div className="stack">{history.data.length === 50 && user.data
          ? <PagedHistory user={user.data} recent={history.data} />
          : <WindowedList items={history.data} estimate={115}>{order => <OrderCard key={order.id} order={order} />}</WindowedList>}
        </div>
      : <Empty icon={<ReceiptText />} title="No orders yet" body="Orders placed from this account will appear here." href="/shops" action="Browse shops" />}
  </>;
}

function OrderDetails({ id, paymentView }: { id: string; paymentView: boolean }) {
  const cart = useCart();
  const user = useUser();
  const client = useQueryClient();
  const live = useRealtimeConnected();
  const history = useOrderHistory(user.data);
  const historyDenied = history.error instanceof ApiError && [401, 403].includes(history.error.status);
  const historyOrder = customerOrderScope(user.data) && !paymentView && !historyDenied
    ? history.data?.find(order => order.id === id) : undefined;
  const result = useQuery<Order>({
    queryKey: orderDetailKey(user.data, id),
    queryFn: async ({ signal }) => {
      try {
        return await api<Order>(`/orders/${encodeURIComponent(id)}`, "GET", undefined, signal);
      } catch (error) {
        if (error instanceof ApiError && [401, 403].includes(error.status)) {
          void client.invalidateQueries({ queryKey: ["user"] });
        }
        throw error;
      }
    },
    enabled: customerOrderScope(user.data) !== null,
    // History already contains all tracking information. Placeholder data
    // renders immediately while fetching the latest authorized detail, but
    // never supplies a payment URI or bypasses a server authorization error.
    placeholderData: paymentView ? undefined : historyOrder,
    refetchOnMount: "always",
    refetchInterval: live ? 30_000 : 3000,
  });
  if (user.error) return <Problem message={user.error.message} retry={() => user.refetch()} />;
  if (user.isPending) return <Pending />;
  if (user.data?.role !== "customer") return <CustomerLogin destination={`/orders/${encodeURIComponent(id)}`} />;
  const denied = result.error instanceof ApiError && [401, 403, 404].includes(result.error.status);
  if (denied || (result.error && (paymentView || (!result.data && !historyOrder)))) return <Problem message={result.error!.message} retry={() => result.refetch()} />;
  if (result.isPending && !historyOrder) return <Pending label="Loading your order." />;
  // A realtime history refresh can be newer than a previously visited detail.
  const detail = result.data;
  const historyIsNewer = historyOrder?.shops.some(shop =>
    Date.parse(shop.updated_at) > Date.parse(detail?.shops.find(item => item.id === shop.id)?.updated_at ?? "")
  );
  const order = (historyIsNewer ? historyOrder : detail) ?? historyOrder;
  if (!order) return <Pending label="Loading your order." />;
  const allCollected = order.shops.every(shop => shop.status === "completed");
  const allReady = order.shops.every(shop => shop.status === "ready" || shop.status === "completed");
  const awaitingUpi = order.shops.some(shop => shop.payment_status === "pending");
  const totalQty = order.shops.reduce((sum, shop) => sum + shop.items.reduce((s, line) => s + line.quantity, 0), 0);
  if (paymentView) return <>
    <PageTitle title="Pay via UPI" back={`/orders/${order.id}`} />
    <section className="surface stack">
      <h2>Order total {rupees(order.total)}</h2>
      <p>{awaitingUpi ? "If you've paid, wait for the shop to verify your payment before trying again." : "There are no outstanding UPI payments for this order."}</p>
    </section>
    {order.shops.map(shop => <section key={shop.id} className="surface stack upi-card">
      <div className="group-title"><h2>{shop.shop_name}</h2><strong>{rupees(shop.subtotal - shop.discount)}</strong></div>
      <ul className="order-item-list" aria-label={`${shop.shop_name} items`}>{shop.items.map(item => <li key={item.id} className="order-item-row"><span>{item.quantity} × {item.name}</span><strong>{rupees(item.total)}</strong></li>)}</ul>
      {shop.payment_status === "pending" && <UpiPayment shop={shop} />}
      {shop.payment_status === "confirmed" && <p>Payment confirmed by the kitchen.</p>}
    </section>)}
    <Link className="button button-outline wide" href={`/orders/${order.id}`}>View order status <ArrowRight size={18} /></Link>
    {!!cart.data?.count && <Link className="button button-outline wide" href="/cart">View other shop carts <ArrowRight size={18} /></Link>}
  </>;
  return <>
    <PageTitle title={allCollected ? "Order collected" : allReady ? "Order ready" : "Track your order"} eyebrow={`ORDER #${orderReference(order.order_number, order.id)}`} back="/orders" />
    {result.error && <Problem message="Could not refresh your order. Showing the last known details." retry={() => result.refetch()} />}
    <div className="tracking-summary surface">
      <CheckCircle2 size={25} />
      <div>
        <h2>{awaitingUpi ? "Awaiting UPI payment confirmation" : allReady && !allCollected ? "Order ready for pickup" : "Order confirmed"}</h2>
        <p>{totalQty} {totalQty === 1 ? "item" : "items"} · Total bill {rupees(order.total)}</p>
      </div>
    </div>
    {awaitingUpi && <Link className="button button-outline wide" href={`/checkout?pay=${order.id}`} prefetch={false} onNavigate={event => navigateStorefront(event, `/checkout?pay=${order.id}`)}>Open UPI payment</Link>}
    <div className="stack">
      {order.shops.map(shop => {
        const shopQty = shop.items.reduce((sum, line) => sum + line.quantity, 0);
        const shopBill = shop.subtotal - shop.discount;
        return (
          <section key={shop.id} className="surface track-card">
            <div className="track-card-head">
              <div>
                <p className="eyebrow"><MapPin size={13} /> Stand {shop.stall}</p>
                <h2>{shop.shop_name}</h2>
              </div>
              <span className={`status ${shop.status}`}>{shop.payment_status === "pending" ? "Awaiting payment" : statusLabel[shop.status]}</span>
            </div>
            <ul className="order-item-list" aria-label={`${shop.shop_name} items`}>
              {shop.items.map(line => (
                <li key={line.id} className="order-item-row">
                  <div className="order-item-left">
                    <span className="order-qty-pill">{line.quantity}×</span>
                    <div className="order-item-info">
                      <strong className="order-line-name">{line.name}</strong>
                      {!!line.options.length && <small>{line.options.map(o => o.name).join(", ")}</small>}
                      {line.note && <small>Note: {line.note}</small>}
                    </div>
                  </div>
                  <strong className="order-line-amount">{rupees(line.total)}</strong>
                </li>
              ))}
            </ul>
            <div className="track-card-foot">
              <span className="subtle">{shopQty} {shopQty === 1 ? "item" : "items"}</span>
              <strong className="track-shop-bill">Shop bill · {rupees(shopBill)}</strong>
            </div>
          </section>
        );
      })}
    </div>
    <dl className="totals" aria-label="Order bill summary">
      <div><dt>Items subtotal ({totalQty} {totalQty === 1 ? "item" : "items"})</dt><dd>{rupees(order.subtotal)}</dd></div>
      {order.discount > 0 && <div className="discount"><dt>Shop offers</dt><dd>−{rupees(order.discount)}</dd></div>}
      <div className="total"><dt>Total bill</dt><dd>{rupees(order.total)}</dd></div>
    </dl>
  </>;
}
