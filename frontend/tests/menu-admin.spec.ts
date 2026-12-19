import { expect, test } from "@playwright/test";
import { signInCustomer } from "./test-mail";

const photo = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAE0lEQVR4nGP8v5QBK2DCLjxYJQBM7gG0qfKk0wAAAABJRU5ErkJggg==",
  "base64",
);

test("a shop owner publishes storefront details, cover photo, and offers on a phone", async ({ page, browser, baseURL }) => {
  const password = process.env.SHOP_ADMIN_PASSWORD;
  if (!password) throw new Error("Set SHOP_ADMIN_PASSWORD for the seeded shop before running this test.");
  const staff = page.context().request;
  expect((await staff.post("/api/v1/auth/admin", { data: { email: "wok-alley@tiffinlane.test", password } })).ok()).toBeTruthy();
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/vendor-admin");
  await page.getByRole("button", { name: "Shop", exact: true }).click();
  await page.getByText("Storefront and About", { exact: true }).click();
  await page.getByLabel("Shop name").fill("Wok Test Kitchen");
  await page.getByLabel("Cuisine").fill("Pan-Asian");
  await page.getByLabel("Stand number").fill("B19");
  await expect(page.getByLabel("Prep time")).toHaveCount(0);
  await page.getByLabel("About this kitchen").fill("Wok-fired lunches, cooked to order.");
  await page.getByLabel("Shop cover photo").setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: photo });
  await expect(page.getByRole("img", { name: "Shop cover preview" })).toBeVisible();
  await page.getByRole("button", { name: "Save storefront" }).click();
  await expect(page.getByText("Storefront updated.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.locator("summary").filter({ has: page.getByText("Offers", { exact: true }) }).click();
  await page.getByRole("button", { name: "Add offer" }).click();
  const editor = page.getByRole("dialog", { name: "Add offer" });
  await editor.getByLabel("Offer title").fill("Wok lunch offer");
  await editor.getByLabel("Offer description").fill("Offer for the lunch menu.");
  await editor.getByLabel("Discount").fill("15");
  await editor.getByLabel("Minimum order").fill("200");
  await editor.getByRole("button", { name: "Save offer" }).click();
  const card = page.getByRole("article", { name: "Wok lunch offer" });
  await expect(card).toBeVisible();

  const guest = await browser.newContext({ baseURL, viewport: { width: 320, height: 780 }, isMobile: true, hasTouch: true });
  try {
    const storefront = await guest.newPage();
    await storefront.goto("/shops/wok-alley");
    const hero = storefront.locator(".menu-hero");
    await expect(hero.getByRole("heading", { name: "Wok Test Kitchen" })).toBeVisible();
    await expect(hero).toContainText(/Pan-Asian.*B19/);
    await expect(hero).not.toContainText(/\bmin(?:s|utes)?\b/i);
    await expect.poll(() => hero.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(8);
    await storefront.getByRole("button", { name: "About", exact: true }).click();
    await expect(storefront.getByText("Wok-fired lunches, cooked to order.")).toBeVisible();
    await expect(storefront.getByText("Collect your order at stand B19.")).toBeVisible();
    await storefront.getByRole("button", { name: "Offers", exact: true }).click();
    await expect(storefront.getByText("15% off on orders from ₹200")).toBeVisible();

    await card.getByRole("button", { name: "Edit offer" }).click();
    const edit = page.getByRole("dialog", { name: "Edit offer" });
    await edit.getByLabel("Show this offer to customers").uncheck();
    await edit.getByRole("button", { name: "Save offer" }).click();
    await expect(card.getByText("Paused")).toBeVisible();
    await storefront.goto("/shops/wok-alley?tab=Offers");
    await expect(storefront.getByRole("heading", { name: "Wok lunch offer" })).toHaveCount(0);
    await expect(storefront.getByRole("heading", { name: "Wok Test Kitchen" })).toBeVisible();
  } finally {
    await guest.close();
  }
  await card.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByRole("dialog", { name: "Remove offer?" }).getByRole("button", { name: "Remove offer" }).click();
  await expect(card).toHaveCount(0);
});

test("shop order cards show dish photos, quantities, and ordered prices on a phone", async ({ page, request }) => {
  const password = process.env.SHOP_ADMIN_PASSWORD;
  if (!password) throw new Error("Set SHOP_ADMIN_PASSWORD for the seeded shop before running this test.");
  const staff = page.context().request;
  expect((await staff.post("/api/v1/auth/admin", { data: { email: "ember-pizza@tiffinlane.test", password } })).ok()).toBeTruthy();
  const photoDish = await staff.post("/api/v1/admin/shops/ember-pizza/products", {
    data: { name: "Kitchen Test Toast", description: "Sourdough with melted cheese.", category: "Sides", price: 7250, photo_base64: photo.toString("base64") },
  });
  expect(photoDish.ok()).toBeTruthy();
  const { id: dishId } = await photoDish.json();

  const email = "menu@example.com";
  await signInCustomer(request, email);
  expect((await request.post("/api/v1/cart/items", { data: { product_id: dishId, quantity: 2, note: "Serve sauce separately" } })).ok()).toBeTruthy();
  const side = await request.post("/api/v1/cart/items", { data: { product_id: "ember-pizza-7" } });
  expect(side.ok()).toBeTruthy();
  const placed = await request.post("/api/v1/checkout/shops/ember-pizza", {
    data: { method: "upi", key: "admin-mobile-photo-ticket", expected_total: (await side.json()).total },
  });
  expect(placed.ok()).toBeTruthy();
  const order = await placed.json();
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/vendor-admin");
  const ticket = page.getByRole("region", { name: `Order #${String(order.order_number).padStart(3, "0")}` });
  await expect(ticket).toBeVisible({ timeout: 15000 });
  const line = ticket.getByRole("listitem").filter({ hasText: "Kitchen Test Toast" });
  await expect(line).toContainText("×2");
  await expect(line).toContainText("₹145");
  await expect(line).toContainText("₹72.50 each");
  await expect(line).toContainText("Serve sauce separately");
  await expect.poll(() => line.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(8);
  await expect(ticket.getByRole("listitem").filter({ hasText: "Masala Potato Wedges" }).getByRole("img", { name: "No dish photo" })).toBeVisible();
  await expect(ticket.getByText("Order total", { exact: true }).locator("..")).toHaveText("Order total₹254");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  expect((await staff.patch(`/api/v1/admin/products/${dishId}`, { data: { price: 9500, photo_base64: null } })).ok()).toBeTruthy();
  await page.reload();
  await expect(line.getByRole("img", { name: "No dish photo" })).toBeVisible();
  await expect(line).toContainText("₹145");
  await ticket.getByRole("button", { name: "Confirm UPI & accept order" }).click();
  await expect(ticket.getByRole("button", { name: "Accept order" })).toHaveCount(0);
  await expect(ticket.getByRole("button", { name: "Mark ready" })).toBeVisible();

  await page.getByRole("button", { name: "Shop", exact: true }).click();
  await expect(page.getByText("Typical prep")).toHaveCount(0);
  await page.getByRole("button", { name: "Pause orders" }).click();
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Resume orders" }).click();
  await expect(page.getByRole("button", { name: "Pause orders" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a shop admin can publish, edit and remove a dish from a phone", async ({ page, context }) => {
  const password = process.env.SHOP_ADMIN_PASSWORD;
  if (!password) throw new Error("Set SHOP_ADMIN_PASSWORD for the seeded shop before running this test.");
  const name = `Menu test toast ${Date.now()}`;

  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/vendor-admin");
  await page.getByLabel("Email").fill("ember-pizza@tiffinlane.test");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Add dish", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Add dish" });
  await editor.getByLabel("Dish name").fill(name);
  await editor.getByLabel("Description").fill("Fresh sourdough and basil.");
  await editor.getByLabel("Price").fill("129.50");
  await editor.getByLabel("Category").fill("Starters");
  await expect(editor.locator('input[name="vegetarian"]')).toHaveCount(0);
  await expect(editor.getByText("Vegetarian only")).toBeVisible();
  await editor.getByLabel("Dish photo").setInputFiles({ name: "toast.png", mimeType: "image/png", buffer: photo });
  await expect(editor.getByRole("img", { name: "Dish photo preview" })).toBeVisible();
  expect(await editor.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth + 1)).toBe(true);
  await page.route("**/api/v1/admin/shops/ember-pizza/products", async route => {
    const saved = await route.fetch({ maxRetries: 0 });
    expect(saved.status()).toBe(201);
    // The save reaches the server, but the browser loses the response.
    await route.abort("connectionreset");
  }, { times: 1 });
  await editor.getByRole("button", { name: "Add to menu" }).click();
  const card = page.getByRole("article", { name });
  await expect(card).toBeVisible();
  await expect(card).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  const storefront = await context.newPage();
  await storefront.goto("/shops/ember-pizza");
  await storefront.getByRole("combobox", { name: "Find a dish on this menu" }).fill(name);
  const publicDish = storefront.locator(".menu-card-2").filter({ hasText: name });
  await expect(publicDish).toContainText("₹129.5");
  await publicDish.locator("img").scrollIntoViewIfNeeded();
  await expect.poll(() => publicDish.locator("img").evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(8);
  await storefront.close();

  await card.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit dish" });
  await edit.getByLabel("Price").fill("149.25");
  await edit.getByLabel("Description").fill("Finished with roasted tomatoes.");
  await edit.getByRole("button", { name: "Remove photo" }).click();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(card).toContainText("₹149.25");
  await expect(card).toContainText("Finished with roasted tomatoes.");
  await expect(card.locator("img")).toHaveCount(0);
  await card.getByRole("button", { name: "Mark sold out" }).click();
  await expect(card.getByRole("button", { name: "Make available" })).toBeVisible();

  await card.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByRole("dialog", { name: "Remove dish?" }).getByRole("button", { name: "Remove dish", exact: true }).click();
  await expect(card).toHaveCount(0);
  await page.goto("/shops/ember-pizza");
  await page.getByRole("combobox", { name: "Find a dish on this menu" }).fill(name);
  await expect(page.getByRole("heading", { name: "No dishes found" })).toBeVisible();
});
