import { expect, test } from "@playwright/test";
import { signInCustomer } from "./test-mail";

test("shop analytics and the Super Admin overview show scoped orders and sales on a phone", async ({ page, request, browser, baseURL }) => {
  const shopPassword = process.env.SHOP_ADMIN_PASSWORD;
  const superPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!shopPassword || !superPassword) throw new Error("Set the disposable stack admin passwords.");
  const staff = page.context().request;
  expect((await staff.post("/api/v1/auth/admin", { data: { email: "ember-pizza@tiffinlane.test", password: shopPassword } })).ok()).toBeTruthy();
  expect((await staff.put("/api/v1/admin/shops/ember-pizza/upi-settings", { data: { upi_id: "analytics.fixture@banktest", current_password: shopPassword } })).ok()).toBeTruthy();

  const email = "analytics@example.com";
  await signInCustomer(request, email);
  const pizza = await request.post("/api/v1/cart/items", { data: { product_id: "ember-pizza-1" } });
  expect(pizza.ok()).toBeTruthy();
  const checkout = await request.post("/api/v1/checkout/shops/ember-pizza", {
    data: { method: "upi", key: "analytics-paid-order", expected_total: (await pizza.json()).total },
  });
  expect(checkout.ok()).toBeTruthy();
  const paidOrder = await checkout.json();
  expect((await staff.post(`/api/v1/admin/orders/${paidOrder.shops[0].id}/confirm-upi`, {
    data: { bank_reference: "analytics001" },
  })).ok()).toBeTruthy();

  const chaat = await request.post("/api/v1/cart/items", { data: { product_id: "chaat-club-1" } });
  expect(chaat.ok()).toBeTruthy();
  expect((await request.post("/api/v1/checkout/shops/chaat-club", {
    data: { method: "upi", key: "analytics-pending-order", expected_total: (await chaat.json()).total },
  })).ok()).toBeTruthy();

  await page.setViewportSize({ width: 320, height: 780 });
    await page.goto("/vendor-admin");
  await page.getByRole("button", { name: "Analytics", exact: true }).click({ timeout: 15000 });
  await expect(page.getByRole("heading", { name: "Ember & Crust analytics" })).toBeVisible();
  await expect(page.locator("dt").filter({ hasText: "Confirmed sales" }).locator("..")).toContainText("₹289");
  await expect(page.getByText("Total orders", { exact: true }).locator("..").locator("dd strong")).toHaveText("1");
  await expect(page.getByRole("row", { name: /Smoked Paneer Pizza/ })).toContainText("₹289");
  await expect(page.getByRole("combobox", { name: "Shop", exact: true })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Period" }).selectOption("today");
  await expect(page.getByText("Four-hour blocks, India time")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const owner = await browser.newContext({ baseURL, viewport: { width: 320, height: 780 }, isMobile: true, hasTouch: true });
  try {
    expect((await owner.request.post("/api/v1/auth/admin", {
      data: { email: process.env.SUPER_ADMIN_EMAIL ?? "super@tiffinlane.test", password: superPassword },
    })).ok()).toBeTruthy();
    const overview = await owner.newPage();
    await overview.goto("/super-duper-admin");
    await overview.getByRole("button", { name: "Analytics", exact: true }).click({ timeout: 15000 });
    await expect(overview.getByRole("heading", { name: "Food court analytics" })).toBeVisible();
    await expect(overview.getByText("Total orders", { exact: true }).locator("..").locator("dd strong")).toHaveText("2");
    await expect(overview.locator("dt").filter({ hasText: "Confirmed sales" }).locator("..")).toContainText("₹289");
    const shopTable = overview.getByRole("table").filter({ has: overview.getByRole("columnheader", { name: "Shop", exact: true }) });
    await expect(shopTable.getByRole("row", { name: /Ember & Crust/ })).toContainText("₹289");
    await expect(shopTable.getByRole("row", { name: /The Chaat Club/ })).toContainText("₹0");
    expect(await overview.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    await shopTable.getByRole("button", { name: /The Chaat Club/ }).click();
    await expect(overview.getByRole("heading", { name: "The Chaat Club analytics" })).toBeVisible();
    await expect(overview.getByText("Total orders", { exact: true }).locator("..").locator("dd strong")).toHaveText("1");
    await expect(overview.locator("dt").filter({ hasText: "Confirmed sales" }).locator("..")).toContainText("₹0");
    await expect(overview.getByText("Awaiting UPI", { exact: true }).first()).toBeVisible();
    await expect(overview.getByRole("heading", { name: "Most ordered products" })).toBeVisible();
    await expect(overview.getByRole("row", { name: /Dahi Papdi Chaat/ })).toBeVisible();
    await expect(overview.getByRole("button", { name: "Orders", exact: true }).and(overview.locator(".analytics-toggle button"))).toHaveAttribute("aria-pressed", "true");
    await overview.getByRole("button", { name: "Sold", exact: true }).click();
    await expect(overview.getByText("Products appear here after their UPI payment is confirmed.")).toBeVisible();
    await overview.getByRole("combobox", { name: "Shop", exact: true }).selectOption("wok-alley");
    await expect(overview.getByText("No orders in this period.")).toBeVisible();
  } finally {
    await owner.close();
  }
});
