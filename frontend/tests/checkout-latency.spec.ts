import { expect, test } from "@playwright/test";
import { signInCustomer } from "./test-mail";

test("UPI checkout opens immediately and renders its saved QR without another request", async ({ page, request }) => {
  const password = process.env.SHOP_ADMIN_PASSWORD;
  if (!password) throw new Error("Set the disposable test stack shop password.");
  expect((await request.post("/api/v1/auth/admin", { data: { email: "chaat-club@tiffinlane.test", password } })).ok()).toBeTruthy();
  expect((await request.put("/api/v1/admin/shops/chaat-club/upi-settings", {
    data: { upi_id: "chaat.fixture@banktest", current_password: password },
  })).ok()).toBeTruthy();
  const session = page.context().request;
  await signInCustomer(session, "checkout-speed@example.com");
  expect((await session.post("/api/v1/cart/items", { data: { product_id: "chaat-club-1" } })).ok()).toBeTruthy();
  await page.goto("/checkout?shop=chaat-club");
  await page.getByText("Pay with UPI app or scan QR", { exact: true }).tap();
  const submit = page.getByRole("button", { name: "Place order and get UPI QR" });
  await expect(submit).toBeEnabled();
  const checkoutGate = Promise.withResolvers<void>();
  const detailGate = Promise.withResolvers<void>();
  let qrRequests = 0;
  await page.route("**/api/v1/checkout/shops/chaat-club", async route => {
    await checkoutGate.promise;
    await route.continue();
  });
  await page.route(/\/api\/v1\/orders\/[a-f0-9]{32}$/, async route => {
    await detailGate.promise;
    await route.continue();
  });
  await page.route("**/upi-qr.png", async route => { qrRequests++; await route.abort(); });
  try {
    const posted = page.waitForResponse(response => response.url().endsWith("/api/v1/checkout/shops/chaat-club") && response.ok());
    const started = Date.now();
    await submit.tap();
    await expect(page.getByRole("heading", { name: "Pay via UPI" })).toBeVisible({ timeout: 1000 });
    await expect(page.getByText("Preparing your secure payment.")).toBeVisible();
    expect(await page.getByRole("img", { name: /UPI QR code/ }).count()).toBe(0);
    console.log(`Checkout feedback: ${Date.now() - started} ms (order POST blocked)`);
    checkoutGate.resolve();
    const response = await posted;
    const order = await response.json();
    const saved = Date.now();
    await expect(page).toHaveURL(`/checkout?pay=${order.id}`, { timeout: 1500 });
    const qr = page.getByRole("img", { name: /UPI QR code/ });
    await expect(qr).toBeVisible({ timeout: 1500 });
    await expect.poll(() => qr.evaluate(img => (img as HTMLImageElement).naturalWidth), { timeout: 1500 }).toBeGreaterThan(0);
    expect(await qr.getAttribute("src")).toBe(order.shops[0].upi_payment.qr_data_url);
    expect(qrRequests).toBe(0);
    console.log(`Saved order to visible QR: ${Date.now() - saved} ms (detail and QR endpoint blocked)`);
  } finally {
    checkoutGate.resolve();
    detailGate.resolve();
  }
});
