import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { setTimeout as wait } from "node:timers/promises";

const [address, count, seconds, mode] = process.argv.slice(2);
const base = new URL(address ?? "http://127.0.0.1:8000");
const users = Number(count ?? 10);
const duration = Number(seconds ?? 300);
if (!["127.0.0.1", "localhost", "[::1]"].includes(base.hostname) ||
    !["http:", "https:"].includes(base.protocol) || base.username || base.password) {
  throw new Error("The load test requires a loopback test server.");
}
if (!Number.isInteger(users) || users < 1 || users > 500 ||
    !Number.isInteger(duration) || duration < 1 || duration > 7200 ||
    (mode && mode !== "--orders")) {
  throw new Error("Usage: node scripts/load-test.mjs LOOPBACK_URL USERS SECONDS [--orders]");
}

const identity = await fetch(new URL("/_test/load-target", base), {
  redirect: "error", signal: AbortSignal.timeout(5000),
});
const marker = identity.ok ? await identity.json() : {};
if (marker.isolated_database !== true || marker.profile !== "postgresql-fixtures") {
  throw new Error("Start the isolated browser test server with a local test PostgreSQL database.");
}

const samples = new Map();
const outcomes = new Map();
let requests = 0;
let errors = 0;
let orders = 0;
let repeatedOrders = 0;
let integrityErrors = 0;
let stopped = false;
const writes = mode === "--orders";

async function request(path, name, cookies, body, method = body ? "POST" : "GET") {
  const started = performance.now();
  let state = "network";
  try {
    const response = await fetch(new URL(path, base), {
      method, redirect: "error", signal: AbortSignal.timeout(6000),
      headers: {
        ...(cookies.size ? { Cookie: [...cookies].map(([key, value]) => key + "=" + value).join("; ") } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body && JSON.stringify(body),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const separator = pair.indexOf("=");
      if (separator > 0) cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
    const data = await response.json();
    state = String(response.status);
    if (!response.ok) throw new Error(state);
    return data;
  } finally {
    if (!samples.has(name)) samples.set(name, []);
    samples.get(name).push(Math.round(performance.now() - started));
    outcomes.set(state, (outcomes.get(state) ?? 0) + 1);
    requests += 1;
    if (!state.startsWith("2")) errors += 1;
    if (requests >= 100 && errors / requests >= 0.05) stopped = true;
  }
}

const start = performance.now();
const end = start + duration * 1000;
const shops = ["ember-pizza", "chaat-club", "wok-alley", "stack-house", "curry-corner", "sugar-spoon"];
await Promise.all(Array.from({ length: users }, async (_, index) => {
  const cookies = new Map();
  const vendor = new Map();
  const owner = new Map();
  for (let iteration = 0; performance.now() < end && !stopped; iteration++) {
    try {
      await request("/api/v1/storefront", "storefront", cookies);
      const shop = writes ? shops[0] : shops[(index + iteration) % shops.length];
      await request("/api/v1/shops/" + shop, "shop_menu", cookies);
      if (writes && index === 0 && iteration % 30 === 0) {
        if (!owner.has("tl_session")) await request("/_test/load-session?role=super", "fixture_session", owner, {});
        await request("/api/v1/admin/analytics?period=today", "court_analytics", owner);
      }
      if (writes && (iteration + index) % 10 === 0) {
        if (!cookies.has("tl_session")) await request("/_test/load-session", "fixture_session", cookies, {});
        const cart = await request("/api/v1/cart/items", "add_item", cookies, { product_id: "ember-pizza-1" });
        const checkout = { key: randomUUID(), expected_total: cart.total, method: "upi" };
        const path = "/api/v1/checkout/shops/ember-pizza";
        const first = await request(path, "order_creation", cookies, checkout);
        const retry = await request(path, "idempotent_retry", cookies, checkout);
        const storedOrder = await request("/api/v1/orders/" + encodeURIComponent(first.id), "order_detail", cookies);
        orders += 1;
        if (first.id === retry.id) repeatedOrders += 1;
        if (first.id !== retry.id || storedOrder.total !== cart.total || storedOrder.shops.length !== 1 ||
            storedOrder.shops[0].shop_id !== "ember-pizza") {
          integrityErrors += 1;
          stopped = true;
          continue;
        }
        if (!vendor.has("tl_session")) await request("/_test/load-session?role=vendor", "fixture_session", vendor, {});
        const ticket = "/api/v1/admin/orders/" + encodeURIComponent(first.shops[0].id);
        await request(ticket + "/confirm-upi", "fixture_payment_confirmation", vendor, { bank_reference: randomUUID().replaceAll("-", "") });
        for (const status of ["accepted", "ready", "completed"]) {
          const updated = await request(ticket, "order_status_update", vendor, { status, pickup_code: first.pickup_code }, "PATCH");
          if (updated.status !== status) {
            integrityErrors += 1;
            stopped = true;
            break;
          }
        }
        await request("/api/v1/notifications", "notification_inbox", cookies);
      }
    } catch {
      // Request outcomes and early-stop counters are recorded by request().
    }
    await wait(850 + Math.random() * 350);
  }
}));

const elapsedSeconds = (performance.now() - start) / 1000;
const routes = Object.fromEntries([...samples].map(([name, values]) => {
  values.sort((a, b) => a - b);
  const at = fraction => values[Math.ceil(values.length * fraction) - 1];
  return [name, { requests: values.length, mean_ms: Math.round(values.reduce((a, b) => a + b) / values.length),
    p50_ms: at(0.5), p95_ms: at(0.95), p99_ms: at(0.99) }];
}));
const thresholdFailures = Object.entries({ storefront: 500, shop_menu: 500, order_creation: 1000 })
  .filter(([name, target]) => routes[name]?.p95_ms >= target)
  .map(([name]) => name);
console.log(JSON.stringify({
  users, requested_seconds: duration, elapsed_seconds: elapsedSeconds, writes, stopped,
  requests, requests_per_second: requests / elapsedSeconds, errors, outcomes: Object.fromEntries(outcomes),
  orders, repeated_orders_with_same_id: repeatedOrders, integrity_errors: integrityErrors, threshold_failures: thresholdFailures, routes,
}, null, 2));
if (stopped || requests === 0 || thresholdFailures.length || errors / Math.max(requests, 1) >= 0.01) process.exitCode = 1;
