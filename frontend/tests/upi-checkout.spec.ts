import { devices, expect, test } from "@playwright/test";
import { readEmailCode, signInCustomer } from "./test-mail";
import type { Cart } from "../lib/api";

test("shop checkout works when the cart response omits optional totals", async ({ page, request }) => {
  const kitchenPassword = process.env.SHOP_ADMIN_PASSWORD;
  if (!kitchenPassword) throw new Error("Set the disposable test stack shop password.");
  expect((await request.post("/api/v1/auth/admin", {
    data: { email: "ember-pizza@tiffinlane.test", password: kitchenPassword },
  })).ok()).toBeTruthy();
  expect((await request.put("/api/v1/admin/shops/ember-pizza/upi-settings", {
    data: { upi_id: "ember.fixture@banktest", current_password: kitchenPassword },
  })).ok()).toBeTruthy();
  const cartRoute = "**/api/v1/cart**";
  await page.route(cartRoute, async route => {
    const response = await route.fetch();
    const cart: Cart = await response.json();
    const groups = cart.groups.map(({ shop, items, subtotal, discount }) => ({ shop, items, subtotal, discount }));
    await route.fulfill({ response, json: { ...cart, groups } });
  });

  await page.goto("/shops/ember-pizza");
  await page.getByRole("button", { name: "Add Basil Lime Soda" }).click();
  const viewCart = page.getByRole("link", { name: /View cart/ });
  await expect(viewCart).toContainText("1 item · ₹89");
  await viewCart.click();
  const shopCart = page.getByRole("region", { name: "Ember & Crust" });
  const shopTotal = shopCart.getByText("Shop total", { exact: true }).locator("..");
  await expect(shopCart.getByText("Items subtotal (1 item)")).toBeVisible();
  await expect(shopTotal).toHaveText("Shop total₹89");

  await shopCart.getByRole("button", { name: "Increase Basil Lime Soda quantity" }).click();
  await expect(shopCart.getByText("Items subtotal (2 items)")).toBeVisible();
  await expect(shopTotal).toHaveText("Shop total₹178");
  await page.reload();
  await expect(shopTotal).toHaveText("Shop total₹178");

  await shopCart.getByRole("link", { name: "Checkout Ember & Crust" }).click();
  await page.getByRole("textbox", { name: "Full Name" }).fill("UPI Customer");
  await page.getByRole("textbox", { name: "Phone number" }).fill("9876543210");
  await page.getByRole("textbox", { name: "Email address" }).fill("upi-checkout@example.com");
  await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await page.getByRole("button", { name: "Send verification code" }).click();
  await page.getByRole("textbox", { name: "Verification code" }).fill(await readEmailCode("upi-checkout@example.com"));
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page.getByRole("heading", { name: "Ember & Crust", exact: true })).toBeVisible();
  await expect(page.getByText("Shop total", { exact: true }).locator("..")).toHaveText("Shop total₹178");
  await page.getByText("Pay with UPI app or scan QR", { exact: true }).click();
  await page.getByRole("button", { name: "Place order and get UPI QR" }).click();
  const payment = page.getByRole("link", { name: "Pay ₹178 via UPI" });
  const uri = new URL((await payment.getAttribute("href"))!);
  expect(uri.searchParams.get("pa")).toBe("ember.fixture@banktest");
  expect(uri.searchParams.get("am")).toBe("178.00");
  const qr = page.getByRole("img", { name: /UPI QR code.*Ember & Crust/ });
  await expect.poll(() => qr.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
});

test("mobile checkout shows the kitchen QR and UPI link until staff confirm payment", async ({ page, browser, baseURL }) => {
  await page.addInitScript(() => {
    // Intercept the OS handoff after React has handled the link's click.
    window.addEventListener("click", event => {
      if (!(event.target instanceof Element) || !event.target.closest("a[href^='upi://pay?']")) return;
      document.documentElement.dataset.testUpiActivation = !event.defaultPrevented && navigator.userActivation.isActive ? "native" : "blocked";
      event.preventDefault();
    });
  });
  const kitchenPassword = process.env.SHOP_ADMIN_PASSWORD;
  if (!kitchenPassword) throw new Error("Set the disposable test stack shop password.");
  const staff = await browser.newContext({ baseURL });
  try {
    const admin = await staff.newPage();
    await admin.goto("/vendor-admin");
    await admin.getByLabel("Email").fill("ember-pizza@tiffinlane.test");
    await admin.getByLabel("Password").fill(kitchenPassword);
    await admin.getByRole("button", { name: "Sign in", exact: true }).click();
    await admin.getByRole("button", { name: "Shop", exact: true }).click();
    await admin.getByText("UPI payment settings", { exact: true }).click();
    await admin.getByLabel("Merchant UPI ID").fill("ember.fixture@banktest");
    await admin.getByLabel("Merchant category code (optional)").fill("5812");
    await admin.locator("form").filter({ has: admin.getByLabel("Merchant UPI ID") }).getByLabel("Current password").fill(kitchenPassword);
    await admin.getByRole("button", { name: "Save UPI settings" }).click();
    await expect(admin.getByText("UPI settings saved.")).toBeVisible();
    await admin.getByRole("button", { name: "Sign out" }).click();
    await expect(admin).toHaveURL(/\/$/);
    expect((await staff.request.post("/api/v1/auth/admin", {
      data: { email: "chaat-club@tiffinlane.test", password: kitchenPassword },
    })).ok()).toBeTruthy();
    const secondSettings = await staff.request.put("/api/v1/admin/shops/chaat-club/upi-settings", {
      data: { upi_id: "chaat.fixture@banktest", current_password: kitchenPassword },
    });
    expect(secondSettings.ok(), `UPI settings returned ${secondSettings.status()}`).toBeTruthy();
    expect((await staff.request.post("/api/v1/auth/logout")).ok()).toBeTruthy();

    const request = page.context().request;
    const email = "upi-reference@example.com";
    await signInCustomer(request, email);
    const added = await request.post("/api/v1/cart/items", { data: { product_id: "ember-pizza-1" } });
    expect(added.ok()).toBeTruthy();
    const amount = ((await added.json()).total / 100).toFixed(2);
    const secondItem = await request.post("/api/v1/cart/items", { data: { product_id: "chaat-club-1" } });
    expect(secondItem.ok()).toBeTruthy();
    const secondCart: Cart = await secondItem.json();
    const secondGroup = secondCart.groups.find(group => group.shop.id === "chaat-club")!;
    const secondAmount = (secondGroup.total / 100).toFixed(2);

    await page.setViewportSize({ width: 320, height: 780 });
    await page.goto("/cart");
    await expect(page.getByRole("region", { name: "The Chaat Club" }).getByText("Dahi Papdi Chaat")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.getByRole("link", { name: "Checkout Ember & Crust" }).click();
    await expect(page.getByRole("heading", { name: "Ember & Crust" })).toBeVisible();
    await page.getByText("Pay with UPI app or scan QR", { exact: true }).click();
    await page.getByRole("button", { name: "Place order and get UPI QR" }).click();
    await expect(page).toHaveURL(/checkout\?pay=[a-f0-9]{32}$/);
    await expect(page.getByRole("heading", { name: "Pay via UPI" })).toBeVisible();
    const firstPaymentUrl = page.url();
    const link = page.getByRole("link", { name: /Pay .+ via UPI/ });
    await expect(link).toHaveText(/^Pay ₹[\d,.]+ via UPI$/);
    const uri = new URL((await link.getAttribute("href"))!);
    expect(uri.protocol).toBe("upi:");
    expect(uri.searchParams.get("pa")).toBe("ember.fixture@banktest");
    expect(uri.searchParams.get("am")).toBe(amount);
    expect(uri.searchParams.get("cu")).toBe("INR");
    const qr = page.getByRole("img", { name: /UPI QR code.*Ember & Crust/ });
    await expect.poll(() => qr.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

    await link.tap();
    await expect(page.locator("html")).toHaveAttribute("data-test-upi-activation", "native");
    await expect(page.locator("style[data-sweep-css]")).toHaveCount(1);
    await expect(page.getByRole("status").filter({ hasText: "Complete payment in your UPI app" })).toBeVisible();

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.reload();
    await link.tap();
    await expect(page.locator("html")).toHaveAttribute("data-test-upi-activation", "native");
    await expect(page.getByRole("status").filter({ hasText: "Complete payment in your UPI app" })).toBeVisible();
    await expect(page.locator("style[data-sweep-css]")).toHaveCount(0);

    await admin.goto("/vendor-admin");
    await admin.getByLabel("Email").fill("ember-pizza@tiffinlane.test");
    await admin.getByLabel("Password").fill(kitchenPassword);
    await admin.getByRole("button", { name: "Sign in", exact: true }).click();
    const ticket = admin.locator(".ticket").filter({ hasText: "Awaiting UPI payment" }).filter({ hasText: "Smoked Paneer Pizza" }).first();
    await expect(ticket).toBeVisible();
    await expect(ticket.getByRole("button", { name: "Accept order", exact: true })).toHaveCount(0);
    await expect(ticket.getByLabel("Bank transaction reference")).toHaveCount(0);
    await ticket.getByRole("button", { name: "Confirm UPI & accept order" }).click();
    await expect(page.getByText("Payment confirmed by the kitchen.")).toBeVisible();
    await expect(qr).toHaveCount(0);
    await page.getByRole("link", { name: "View other shop carts" }).click();
    await expect(page.getByRole("region", { name: "Ember & Crust" })).toHaveCount(0);
    await page.getByRole("link", { name: "Checkout The Chaat Club" }).click();
    await page.getByText("Pay with UPI app or scan QR", { exact: true }).click();
    await page.getByRole("button", { name: "Place order and get UPI QR" }).click();
    await expect(page).toHaveURL(/checkout\?pay=[a-f0-9]{32}$/);
    expect(page.url()).not.toBe(firstPaymentUrl);
    const secondUri = new URL((await link.getAttribute("href"))!);
    expect(secondUri.searchParams.get("pa")).toBe("chaat.fixture@banktest");
    expect(secondUri.searchParams.get("am")).toBe(secondAmount);
    expect(secondUri.searchParams.get("tr")).not.toBe(uri.searchParams.get("tr"));
    const secondQr = page.getByRole("img", { name: /UPI QR code.*The Chaat Club/ });
    await expect.poll(() => secondQr.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await expect(page.getByRole("link", { name: "View other shop carts" })).toHaveCount(0);
  } finally {
    await staff.close();
  }
});

test("iPhone checkout uses the selected UPI app without invoking the generic handler", async ({ browser, baseURL, request }) => {
  const kitchenPassword = process.env.SHOP_ADMIN_PASSWORD;
  if (!kitchenPassword) throw new Error("Set the disposable test stack shop password.");
  const owner = await request.post("/api/v1/auth/admin", {
    data: { email: "ember-pizza@tiffinlane.test", password: kitchenPassword },
  });
  expect(owner.ok()).toBeTruthy();
  const merchant = await request.put("/api/v1/admin/shops/ember-pizza/upi-settings", {
    data: { upi_id: "ember.fixture@banktest", upi_mcc: "5812", current_password: kitchenPassword },
  });
  expect(merchant.ok()).toBeTruthy();

  const iphone = await browser.newContext({ ...devices["iPhone 13"], baseURL, reducedMotion: "reduce" });
  try {
    await iphone.addInitScript(() => {
      window.addEventListener("click", event => {
        if (!(event.target instanceof Element)) return;
        const link = event.target.closest<HTMLAnchorElement>("a[href*='?pa=']");
        if (!link) return;
        const active = !event.defaultPrevented && navigator.userActivation.isActive;
        document.documentElement.dataset.testUpiHandoff = `${link.protocol}${active ? "native" : "blocked"}`;
        event.preventDefault();
      });
    });
    const email = "upi-iphone@example.com";
    await signInCustomer(iphone.request, email);
    const added = await iphone.request.post("/api/v1/cart/items", { data: { product_id: "ember-pizza-1" } });
    expect(added.ok()).toBeTruthy();
    const paid = await iphone.request.post("/api/v1/checkout/upi", {
      data: { key: "iphone-upi-test-order", expected_total: (await added.json()).total },
    });
    expect(paid.ok()).toBeTruthy();
    const order = await paid.json();
    const query = new URL(order.shops[0].upi_payment.uri).search;

    const page = await iphone.newPage();
    await page.goto(`/checkout?pay=${order.id}`);
    const pay = page.getByRole("button", { name: /^Pay ₹.+ via UPI$/ });
    await expect(pay).toBeEnabled();
    await expect(page.locator("a[href^='upi://'], a[href^='whatsapp:']")).toHaveCount(0);
    await pay.tap();
    await expect(pay).toHaveAttribute("aria-expanded", "true");
    const apps = page.getByRole("region", { name: "Choose a UPI app" });
    await expect(apps).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute("data-test-upi-handoff", /.+/);

    for (const [name, prefix] of [
      ["Google Pay", "gpay://upi/pay"],
      ["PhonePe", "phonepe://pay"],
      ["Navi UPI", "navi://upi/pay"],
      ["Paytm", "paytmmp://upi/pay"],
      ["BHIM", "bhim://upi/pay"],
      ["CRED", "credpay://upi/pay"],
    ]) {
      const app = apps.getByRole("link", { name, exact: true });
      await expect(app).toHaveAttribute("href", prefix + query);
      await app.tap();
      await expect(page.locator("html")).toHaveAttribute("data-test-upi-handoff", `${new URL(prefix).protocol}native`);
    }
    await expect(page.getByRole("img", { name: /UPI QR code.*Ember & Crust/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await pay.tap();
    await expect(apps).toHaveCount(0);
  } finally {
    await iphone.close();
  }
});
