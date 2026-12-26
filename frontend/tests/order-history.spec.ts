import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signInCustomer } from "./test-mail";

test("orders open from the warm private history even when a refresh is slow", async ({ page }) => {
  const request = page.context().request;
  await signInCustomer(request, "history-warm@example.com");
  const added = await request.post("/api/v1/cart/items", { data: { product_id: "chaat-club-1" } });
  expect(added.ok()).toBeTruthy();
  const placed = await request.post("/api/v1/checkout/shops/chaat-club", {
    data: { method: "cash", key: randomUUID(), expected_total: (await added.json()).total },
  });
  expect(placed.ok()).toBeTruthy();
  const order = await placed.json();
  const label = `Order #${String(order.order_number).padStart(3, "0")}`;

  const gate = Promise.withResolvers<void>();
  const warmed = page.waitForResponse(response => response.url().endsWith("/api/v1/orders") && response.ok());
  try {
    await page.goto("/shops");
    await warmed;
    // Block any subsequent history reads. Navigation must not wait for one.
    await page.route("**/api/v1/orders", async route => {
      await gate.promise;
      await route.continue();
    });
    const started = Date.now();
    await page.getByRole("link", { name: "Orders", exact: true }).tap();
    await expect(page.getByRole("heading", { name: "Your orders" })).toBeVisible();
    await expect(page.getByText(label, { exact: true })).toBeVisible({ timeout: 1500 });
    console.log(`Warm orders tab: ${Date.now() - started} ms (refresh blocked)`);
    await expect(page.getByRole("status", { name: "Loading your orders" })).toHaveCount(0);
    await page.getByRole("link", { name: "Shop", exact: true }).tap();
    await page.getByRole("link", { name: "Orders", exact: true }).tap();
    await expect(page.getByText(label, { exact: true })).toBeVisible({ timeout: 1500 });
  } finally { gate.resolve(); }
});

test("direct orders entry bootstraps history without a sequential history request", async ({ page }) => {
  const request = page.context().request;
  await signInCustomer(request, "history-direct@example.com");
  const added = await request.post("/api/v1/cart/items", { data: { product_id: "chaat-club-1" } });
  expect(added.ok()).toBeTruthy();
  const placed = await request.post("/api/v1/checkout/shops/chaat-club", {
    data: { method: "cash", key: randomUUID(), expected_total: (await added.json()).total },
  });
  expect(placed.ok()).toBeTruthy();
  const order = await placed.json();
  // Delay ordinary history GETs: the bootstrap must supply the initial content.
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/v1/orders", async route => { await gate.promise; await route.continue(); });
  try {
    const bootstrap = page.waitForResponse(r => r.url().includes("/auth/me?include_orders=true") && r.ok());
    await page.goto("/orders");
    const response = await bootstrap;
    expect((await response.json()).orders[0].id).toBe(order.id);
    await expect(page.getByText(`Order #${String(order.order_number).padStart(3, "0")}`, { exact: true })).toBeVisible({ timeout: 1500 });
  } finally { gate.resolve(); }
});

test("clicking any order opens tracking from history while detail is blocked", async ({ page }) => {
  const request = page.context().request;
  await signInCustomer(request, "history-details@example.com");
  const added = await request.post("/api/v1/cart/items", { data: { product_id: "chaat-club-1" } });
  expect(added.ok()).toBeTruthy();
  const placed = await request.post("/api/v1/checkout/shops/chaat-club", {
    data: { method: "cash", key: randomUUID(), expected_total: (await added.json()).total },
  });
  expect(placed.ok()).toBeTruthy();
  const order = await placed.json();
  const label = `Order #${String(order.order_number).padStart(3, "0")}`;
  const gate = Promise.withResolvers<void>();
  const detailRequested = Promise.withResolvers<void>();
  await page.route(`**/api/v1/orders/${order.id}`, async route => {
    detailRequested.resolve();
    await gate.promise;
    await route.continue();
  });
  try {
    await page.goto("/orders");
    const card = page.getByRole("link").filter({ hasText: label });
    await expect(card).toBeVisible();
    const started = Date.now();
    await card.tap();
    await expect(page.getByRole("heading", { name: "Track your order" })).toBeVisible({ timeout: 1500 });
    await expect(page.getByText("Dahi Papdi Chaat", { exact: true })).toBeVisible({ timeout: 1500 });
    await expect(page.getByText(label.toUpperCase(), { exact: true })).toBeVisible();
    console.log(`Order detail navigation: ${Date.now() - started} ms (detail response blocked)`);
    await detailRequested.promise;
    const detailResponse = page.waitForResponse(r => r.url().endsWith(`/api/v1/orders/${order.id}`) && r.ok());
    gate.resolve();
    await detailResponse;
    await expect(page.getByRole("heading", { name: "Track your order" })).toBeVisible();
  } finally { gate.resolve(); }
});

test("older orders append on demand and stop at the end", async ({ page }) => {
  await signInCustomer(page.context().request, "history-pages@example.com");
  const orders = Array.from({ length: 51 }, (_, index) => ({
    id: String(index + 1).padStart(32, "0"), total: 100, shops: [],
    created_at: new Date().toISOString(), order_number: 51 - index,
  }));
  await page.route("**/api/v1/auth/me?include_orders=true", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), orders: orders.slice(0, 50) } });
  });
  await page.route("**/api/v1/orders", route => route.fulfill({ json: orders.slice(0, 50) }));
  await page.route("**/api/v1/orders?size=20&before=*", async route => {
    expect(new URL(route.request().url()).searchParams.get("before")).toEqual(orders[49].id);
    await route.fulfill({ json: orders.slice(50) });
  });
  await page.goto("/orders");
  const cards = page.locator("a.order-card");
  await expect(cards.first()).toContainText("#051");
  await expect.poll(() => cards.count()).toBeLessThan(50);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(cards.last()).toContainText("#002");
  await expect(cards.first()).not.toContainText("#051");
  await page.getByRole("button", { name: "Load older orders" }).click();
  await expect(cards.last()).toContainText("#001");
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(cards.first()).toContainText("#051");
  await page.getByRole("button", {name:"Show all 51 at once"}).click();
  await expect(cards).toHaveCount(51);
  await expect(page.getByRole("button", { name: "Load older orders" })).toHaveCount(0);
});
