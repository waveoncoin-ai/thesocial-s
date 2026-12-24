import { expect, test } from "@playwright/test";
import { readEmailCode } from "./test-mail";

for (const path of ["/shops", "/shops/chaat-club"]) {
  test(`adds instantly and reconciles queued taps from ${path}`, async ({ page }) => {
    const endpoint = "**/api/v1/cart/items";
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    let requests = 0;
    await page.route(endpoint, async route => {
      if (++requests === 1) {
        await first.promise;
        await route.continue();
      } else {
        await second.promise;
        await route.fulfill({ status: 409, json: { detail: "This item is currently unavailable." } });
      }
    });

    try {
      await page.goto(path);
      const plus = page.getByRole("button", { name: "Add Dahi Papdi Chaat" });
      const firstRequest = page.waitForRequest(endpoint);
      await plus.tap();
      await firstRequest;
      await expect(page.locator(".cart-badge")).toHaveText("1");
      await expect(page.getByRole("group", { name: "Quantity for Dahi Papdi Chaat" })).toContainText("1");
      await page.getByRole("button", { name: "Increase Dahi Papdi Chaat quantity" }).tap();
      await expect(page.getByRole("group", { name: "Quantity for Dahi Papdi Chaat" })).toContainText("2");
      await expect(page.locator(".cart-badge")).toHaveText("2");
      expect(requests).toBe(1);

      const cartLink = path === "/shops" ? page.locator('nav[aria-label="Main navigation"] a[href="/cart"]')
        : page.getByRole("link", { name: /View cart/ });
      await cartLink.tap();
      await expect(page.getByText("Dahi Papdi Chaat", { exact: true })).toBeVisible();
      await expect(page.locator(".stepper")).toContainText("2");
      await expect(page.getByRole("button", { name: "Decrease Dahi Papdi Chaat quantity" })).toBeEnabled();
      // The cart preview can show checkout, but the checkout screen itself waits
      // for the real server quantities before allowing an order to be placed.

      const nextRequest = page.waitForRequest(endpoint);
      first.resolve();
      await nextRequest;
      await expect(page.locator(".cart-badge")).toHaveText("2");
      await expect(page.locator(".stepper")).toContainText("2");

      second.resolve();
      await expect(page.locator(".cart-badge")).toHaveText("1");
      await expect(page.locator(".stepper")).toContainText("1");
      await expect(page.getByText("This item is currently unavailable.")).toBeVisible();
      await expect(page.getByRole("link", { name: "Checkout The Chaat Club" })).toBeVisible();

      await page.reload();
      await expect(page.locator(".cart-badge")).toHaveText("1");
    } finally {
      first.resolve();
      second.resolve();
    }
  });
}

test("keeps pending additions when navigating to another kitchen", async ({ page }) => {
  const gate = Promise.withResolvers<void>();
  const endpoint = "**/api/v1/cart/items";
  await page.route(endpoint, async route => {
    await gate.promise;
    await route.continue();
  });

  try {
    await page.goto("/shops");
    const before = page.waitForRequest(endpoint);
    await page.getByRole("button", { name: "Add Dahi Papdi Chaat" }).tap();
    await before;
    await page.getByRole("link", { name: "Ember & Crust", exact: true }).tap();
    await expect(page.getByRole("heading", { name: "Ember & Crust", exact: true })).toBeVisible();
    await expect(page.locator(".cart-badge")).toHaveText("1");
    const confirmed = page.waitForResponse(response => response.url().endsWith("/cart/items") && response.ok());
    gate.resolve();
    await confirmed;
    await expect(page.locator(".cart-badge")).toHaveText("1");
  } finally {
    gate.resolve();
  }
});

test("closes the customization sheet and previews extras before saving", async ({ page }) => {
  const gate = Promise.withResolvers<void>();
  const endpoint = "**/api/v1/cart/items";
  await page.route(endpoint, async route => {
    await gate.promise;
    await route.continue();
  });

  try {
    await page.goto("/shops/ember-pizza");
    await page.getByRole("button", { name: "Add Smoked Paneer Pizza" }).tap();
    const dialog = page.getByRole("dialog", { name: "Smoked Paneer Pizza" });
    await dialog.getByLabel("Make it large").check();
    const requested = page.waitForRequest(endpoint);
    await dialog.getByRole("button", { name: "ADD", exact: true }).tap();
    await requested;
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".cart-badge")).toHaveText("1");
    await page.getByRole("link", { name: /View cart/ }).tap();
    await expect(page.getByText("Make it large", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Checkout Ember & Crust" }).tap();
    await expect(page.getByText("Saving your cart…")).toBeVisible();
    const confirmed = page.waitForResponse(response => response.url().endsWith("/cart/items") && response.ok());
    gate.resolve();
    await confirmed;
    await expect(page.getByText("Saving your cart…")).toHaveCount(0);
    await page.goBack();
    await expect(page.getByText("Make it large", { exact: true })).toBeVisible();
  } finally {
    gate.resolve();
  }
});

test("shows the centered storefront loader on open and refresh", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  const storefront = "**/api/v1/storefront";
  const heading = page.getByRole("heading", { name: "Getting your food ready!" });

  for (const navigate of [() => page.goto("/"), () => page.reload()]) {
    let release = () => {};
    const wait = new Promise<void>(resolve => { release = resolve; });
    await page.route(storefront, async route => {
      await wait;
      await route.continue();
    });
    try {
      const requested = page.waitForRequest(storefront);
      await navigate();
      await requested;
      await expect(heading).toBeVisible();
      const loader = page.getByRole("status").filter({ has: heading });
      await expect(loader.getByText("The Social's", { exact: true })).toBeVisible();
      const logo = loader.locator("img[src='/the-socials-logo.png']");
      await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      const headingBox = (await heading.boundingBox())!;
      const logoBox = (await logo.boundingBox())!;
      expect(Math.abs(logoBox.x + logoBox.width / 2 - 160)).toBeLessThan(1);
      expect(headingBox.y + headingBox.height).toBeLessThan(logoBox.y);
    } finally {
      release();
    }

    await expect(page.getByRole("heading", { name: "Good food, good company." })).toBeVisible();
    await expect(heading).toHaveCount(0);
    await page.unroute(storefront);
  }
});

test("main screens fit 320 to 430 pixel phones", async ({ page }) => {
  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 780 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Good food, good company." })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("link")).toHaveCount(5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole("link", { name: "Explore menus" }).click();
    await expect(page.getByRole("heading", { name: "Explore the kitchens" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test("guest orders from two kitchens and follows shop updates", async ({ page, browser, baseURL }) => {
  test.setTimeout(90_000);
  await page.goto("/shops/ember-pizza");
  await page.getByRole("button", { name: "Add Smoked Paneer Pizza" }).click();
  await page.getByLabel("Make it large").check();
  const firstSaved = page.waitForResponse(r => r.url().endsWith("/cart/items") && r.ok());
  await page.getByRole("dialog", { name: "Smoked Paneer Pizza" }).getByRole("button", { name: "ADD", exact: true }).click();
  await expect(page.locator(".cart-badge")).toHaveText("1");
  await firstSaved;

  await page.goto("/shops/chaat-club");
  await page.getByRole("button", { name: "Add Dahi Papdi Chaat" }).click();
  await expect(page.locator(".cart-badge")).toHaveText("2");
  await page.getByRole("link", { name: /View cart/ }).click();
  await expect(page.getByRole("heading", { name: "The Chaat Club cart" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ember & Crust" })).toHaveCount(0);
  await page.getByRole("link", { name: "Go back" }).click();
  await expect(page.getByRole("heading", { name: "Ember & Crust" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "The Chaat Club" })).toBeVisible();
  await page.getByRole("link", { name: "Checkout Ember & Crust" }).click();
  await page.getByRole("textbox", { name: "Full Name" }).fill("Ordering Customer");
  await page.getByRole("textbox", { name: "Phone number" }).fill("9876543210");
  await page.getByRole("textbox", { name: "Email address" }).fill("ordering@example.com");
  await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await page.getByRole("button", { name: "Send verification code" }).click();
  await page.getByRole("textbox", { name: "Verification code" }).fill(await readEmailCode("ordering@example.com"));
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await page.getByText("Pay with UPI app or scan QR", { exact: true }).click();
  await page.getByRole("button", { name: "Place order and get UPI QR" }).click();
  await page.getByRole("link", { name: "View order status" }).click();
  await expect(page).toHaveURL(/\/orders\/[a-f0-9]{32}$/);
  await expect(page.getByRole("heading", { name: "Track your order" })).toBeVisible();
  await expect(page.locator(".track-card")).not.toContainText(/\bmin(?:s|utes)?\b/i);
  await expect(page.getByRole("heading", { name: "Ember & Crust" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "The Chaat Club" })).toHaveCount(0);
  const firstOrderUrl = page.url();
  await page.goto("/cart");
  await page.getByRole("link", { name: "Checkout The Chaat Club" }).click();
  await page.getByText("Pay with UPI app or scan QR", { exact: true }).click();
  await page.getByRole("button", { name: "Place order and get UPI QR" }).click();
  await page.getByRole("link", { name: "View order status" }).click();
  await expect(page).toHaveURL(/\/orders\/[a-f0-9]{32}$/);
  await expect(page.getByRole("heading", { name: "The Chaat Club" })).toBeVisible();
  expect(page.url()).not.toBe(firstOrderUrl);
  const secondOrderUrl = page.url();
  await page.goto(firstOrderUrl);
  const password = process.env.SHOP_ADMIN_PASSWORD;
  if (!password) throw new Error("Set SHOP_ADMIN_PASSWORD for the seeded shop before running this test.");
  const operator = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const shop = await operator.newPage();
    await shop.goto("/vendor-admin");
    await shop.getByLabel("Email").fill("ember-pizza@tiffinlane.test");
    await shop.getByLabel("Password").fill(password);
    await shop.getByRole("button", { name: "Sign in", exact: true }).click();
    const ticket = shop.locator(".ticket").filter({ hasText: "Smoked Paneer Pizza" }).first();
    await expect(ticket).toBeVisible();
    await expect(shop.getByText("Dahi Papdi Chaat")).toHaveCount(0);
    await expect(ticket.getByLabel("Bank transaction reference")).toHaveCount(0);
    await ticket.getByRole("button", { name: "Confirm UPI & accept order" }).click();
    await expect(ticket.getByRole("button", { name: "Accept order" })).toHaveCount(0);
    await expect(ticket.getByRole("button", { name: "Start preparing" })).toHaveCount(0);
    await expect(page.locator(".track-card").getByText("Accepted", { exact: true })).toBeVisible();
    await ticket.getByRole("button", { name: "Mark ready" }).click();
    await expect(page.getByText("Ready for pickup")).toBeVisible();
    const pickup = await page.getByLabel("Collection code").locator("strong").innerText();
    expect(pickup).toMatch(/^[0-9]{4}$/);
    const codeInput = ticket.getByRole("textbox", { name: "Collection code" });
    await expect(codeInput).toHaveAttribute("maxlength", "4");
    await codeInput.fill(pickup);
    await ticket.getByRole("button", { name: "Confirm collection" }).click();
    await expect(page.getByText("Collected", { exact: true })).toBeVisible();
  } finally {
    await operator.close();
  }
  await page.goto(secondOrderUrl);
  const owner = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const admin = await owner.newPage();
    await admin.goto("/super-duper-admin");
    await admin.getByLabel("Email").fill(process.env.SUPER_ADMIN_EMAIL ?? "super@tiffinlane.test");
    await admin.getByLabel("Password").fill(process.env.SUPER_ADMIN_PASSWORD!);
    await admin.getByRole("button", { name: "Sign in", exact: true }).click();
    const ticket = admin.locator(".ticket").filter({ hasText: "Dahi Papdi Chaat" }).first();
    await expect(ticket).toBeVisible();
    await expect(ticket.getByLabel("Bank transaction reference")).toHaveCount(0);
    await ticket.getByRole("button", { name: "Confirm UPI & accept order" }).click();
    await expect(ticket.getByRole("button", { name: "Accept order" })).toHaveCount(0);
    await ticket.getByRole("button", { name: "Mark ready" }).click();
    await expect(page.getByText("Ready for pickup")).toBeVisible();
    const pickup = await page.getByLabel("Collection code").locator("strong").innerText();
    expect(pickup).toMatch(/^[0-9]{4}$/);
    const input = ticket.getByRole("textbox", { name: "Collection code" });
    await expect(input).toHaveAttribute("maxlength", "4");
    await input.fill(pickup);
    await ticket.getByRole("button", { name: "Confirm collection" }).click();
    await expect(page.getByText("Collected", { exact: true })).toBeVisible();
  } finally {
    await owner.close();
  }
});

test("appearance preview stays private until Super Admin publishes", async ({ page }) => {
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error("Set SUPER_ADMIN_PASSWORD before running this test.");
  await page.goto("/super-duper-admin");
  await page.getByLabel("Email").fill(process.env.SUPER_ADMIN_EMAIL ?? "super@tiffinlane.test");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await page.getByRole("button", { name: /^Diwali/ }).click();
  await expect(page.locator(".phone-preview")).toHaveAttribute("data-festival-wallpaper", "diwali");
  await expect(page.locator(".phone-preview .festival-header")).toHaveCSS("background-image", /Diwali%20colour%20pal/);
  await expect(page.locator(".phone-preview .bottom-glass-item.is-active")).toHaveCSS("background-color", "rgb(190, 4, 7)");
  const wallpaper = await page.request.get("/festival-palettes/Diwali%20colour%20pal/wallpaper.webp");
  expect(wallpaper.status()).toBe(200);
  const live = page.context().request;
  const before = await live.get("/api/v1/storefront");
  expect((await before.json()).theme.id).toBe("default");
  await page.getByRole("button", { name: "Publish selected" }).click();
  await expect(page.getByText("Diwali is now the base theme.")).toBeVisible();
  const changed = await live.get("/api/v1/storefront");
  expect((await changed.json()).theme.id).toBe("diwali");
  await page.goto("/");
  await expect(page.locator(".app-shell")).toHaveAttribute("data-festival-wallpaper", "diwali");
  await expect(page.locator(".topbar")).toHaveCSS("background-image", /Diwali%20colour%20pal/);
  await expect(page.locator(".bottom-glass-item[aria-current=page]")).toHaveCSS("background-color", "rgb(190, 4, 7)");
  await page.goto("/super-duper-admin");
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await page.getByRole("button", { name: /^Onam/ }).click();
  await page.getByLabel("Palette name").fill("Onam at The Social's");
  await page.getByLabel("Background image").selectOption("holi");
  await expect(page.locator(".phone-preview")).toHaveAttribute("data-festival-wallpaper", "holi");
  await page.getByLabel("primary hex colour").fill("#136137");
  await expect(page.locator(".phone-preview .palette-preview-menu")).toHaveCSS("--glass-button-fill", "#136137");
  await expect(page.locator(".phone-preview .hero-button")).toHaveAttribute("data-glass-host", "");
  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect(page.getByText("Palette saved as a draft.")).toBeVisible();
  await expect(page.getByLabel("Background image")).toHaveValue("holi");
  const scheduled = new Date(Date.now() + 86_400_000 + 19_800_000);
  await page.getByLabel("Start", { exact: true }).fill(scheduled.toISOString().slice(0, 16));
  scheduled.setUTCDate(scheduled.getUTCDate() + 1);
  await page.getByLabel("End", { exact: true }).fill(scheduled.toISOString().slice(0, 16));
  await page.getByRole("button", { name: "Schedule theme" }).click();
  await expect(page.getByText("Palette schedule saved.")).toBeVisible();
  expect((await (await live.get("/api/v1/storefront")).json()).theme.id).toBe("diwali");
  await page.getByText("Publishing history", { exact: true }).click();
  await page.getByRole("button", { name: "Reset to default", exact: true }).click();
  await expect(page.getByText("Default is now the base theme.")).toBeVisible();
});

test("PWA manifest and offline page work without caching checkout", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Good food, good company." })).toBeVisible();
  const manifest = await context.request.get("/manifest.webmanifest");
  expect(manifest.ok()).toBe(true);
  expect(await manifest.json()).toMatchObject({ display: "standalone", start_url: "/" });
  const icon = await context.request.get("/pwa-icon/192");
  expect(icon.ok()).toBe(true);
  expect(icon.headers()["content-type"]).toContain("image/png");
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.goto("/checkout");
  await expect(page.getByRole("heading", { name: "You’re offline" })).toBeVisible();
});


test("quantity controls can undo an unsaved add and re-add during removal", async ({ page }) => {
  const addGate = Promise.withResolvers<void>();
  const removeGate = Promise.withResolvers<void>();
  let adds = 0;
  await page.route("**/api/v1/cart/items", async route => {
    if (++adds === 1) await addGate.promise;
    await route.continue();
  });
  await page.route("**/api/v1/cart/items/*", async route => {
    if (route.request().method() === "PATCH") await removeGate.promise;
    await route.continue();
  });
  const add = page.getByRole("button", { name: "Add Dahi Papdi Chaat" });
  const quantity = page.getByRole("group", { name: "Quantity for Dahi Papdi Chaat" });
  try {
    await page.goto("/shops/chaat-club");
    const requested = page.waitForRequest("**/api/v1/cart/items");
    await add.tap();
    await requested;
    await expect(quantity).toContainText("1");
    await page.getByRole("button", { name: "Increase Dahi Papdi Chaat quantity" }).tap();
    await expect(quantity).toContainText("2");
    await page.getByRole("button", { name: "Decrease Dahi Papdi Chaat quantity" }).tap();
    await expect(quantity).toContainText("1");
    await page.getByRole("button", { name: "Decrease Dahi Papdi Chaat quantity" }).tap();
    await expect(add).toBeVisible();
    await expect(page.locator(".cart-badge")).toHaveCount(0);
    const removing = page.waitForRequest(request => request.method() === "PATCH" && request.url().includes("/cart/items/"));
    addGate.resolve();
    await removing;
    await expect(add).toBeVisible();
    await add.tap();
    await expect(quantity).toContainText("1");
    const finalWrite = page.waitForResponse(response => response.url().endsWith("/cart/items") && response.ok());
    removeGate.resolve();
    await finalWrite;
    await expect(quantity).toContainText("1");
    await page.reload();
    await expect(quantity).toContainText("1");
    expect((await (await page.request.get("/api/v1/cart")).json()).count).toBe(1);
  } finally { addGate.resolve(); removeGate.resolve(); }
});
