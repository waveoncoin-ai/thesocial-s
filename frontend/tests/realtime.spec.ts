import { expect, test, type Page } from "@playwright/test";

function liveMessages(page: Page) {
  const types: string[] = [];
  page.on("websocket", ws => {
    if (!ws.url().endsWith("/api/v1/realtime/ws")) return;
    ws.on("framereceived", frame => {
      try { types.push(JSON.parse(String(frame.payload)).type); } catch { /* Non-JSON frames are not events. */ }
    });
  });
  return types;
}

test("vendor menu edits reach customers and carts without reload", async ({ page, browser, baseURL }) => {
  const staff = await browser.newContext({ baseURL });
  const directory = await browser.newContext({ baseURL });
  try {
    const admin = await staff.newPage();
    const listing = await directory.newPage();
    const messages = liveMessages(page);
    const directoryMessages = liveMessages(listing);
    await page.goto("/shops/ember-pizza");
    await listing.goto("/shops");
    await expect(page.getByRole("heading", { name: "Ember & Crust" })).toBeVisible();
    await expect.poll(() => messages.includes("ready")).toBe(true);
    await expect.poll(() => directoryMessages.includes("ready")).toBe(true);
    await admin.goto("/vendor-admin");
    await admin.getByLabel("Email").fill("ember-pizza@tiffinlane.test");
    await admin.getByLabel("Password").fill(process.env.SHOP_ADMIN_PASSWORD!);
    await admin.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(admin.getByRole("button", { name: "Sign out" })).toBeVisible();

    // Use the authenticated vendor API from its own browser origin, exactly as
    // the menu editor does. Neither customer tab navigates or refreshes.
    const vendorWrite = async (path: string, method: string, body?: object) => {
      const response = await admin.evaluate(async ({ path, method, body }) => {
        const res = await fetch(`/api/v1/admin${path}`, {
          method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
        });
        return { status: res.status, data: await res.json() };
      }, { path, method, body });
      expect(response.status).toBeGreaterThanOrEqual(200);
      expect(response.status).toBeLessThan(300);
      return response.data;
    };
    const addedAt = performance.now();
    const created = await vendorWrite("/shops/ember-pizza/products", "POST", {
      name: "WebSocket Test Dish", description: "Live menu test", category: "Drinks", price: 4200, vegetarian: true,
    });
    const dish = page.locator(`#dish-${created.id}`);
    await expect.poll(() => messages.includes("catalog"), { timeout: 3500 }).toBe(true);
    await expect(dish).toContainText("WebSocket Test Dish", { timeout: 3500 });
    await expect(listing.getByRole("button", { name: "Add WebSocket Test Dish" })).toBeVisible({ timeout: 3500 });
    console.log(`Dish added and visible on both customer views after ${Math.round(performance.now() - addedAt)}ms`);
    await dish.getByRole("button", { name: "Add WebSocket Test Dish" }).click();
    await expect(page.locator(".cart-badge")).toHaveText("1");
    await page.getByRole("link", { name: /View cart/ }).click();
    await expect(page.getByText("WebSocket Test Dish", { exact: true })).toBeVisible();
    const previousConnections = directoryMessages.filter(type => type === "ready").length;
    await directory.setOffline(true);
    await vendorWrite(`/products/${created.id}`, "PATCH", { name: "Updated Live Dish", price: 6400 });
    await expect(page.getByText("Updated Live Dish", { exact: true })).toBeVisible({ timeout: 3500 });
    await expect(page.locator(".cart-item-price")).toHaveText("₹64");
    await directory.setOffline(false);
    await expect.poll(() => directoryMessages.filter(type => type === "ready").length, { timeout: 10_000 }).toBeGreaterThan(previousConnections);
    await expect(listing.getByRole("button", { name: "Add Updated Live Dish" })).toBeVisible({ timeout: 3500 });
    await vendorWrite(`/products/${created.id}`, "DELETE");
    await expect(listing.getByRole("button", { name: "Add Updated Live Dish" })).toHaveCount(0, { timeout: 3500 });
    await expect(page.getByText(/unavailable/i).first()).toBeVisible({ timeout: 3500 });
  } finally {
    await staff.close();
    await directory.close();
  }
});
