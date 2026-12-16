import { expect, test } from "@playwright/test";

test("public pages omit staff links and retired staff URLs return 404", async ({ page }) => {
  for (const path of ["/", "/account"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: path === "/" ? "Good food, good company." : "Account settings" })).toBeVisible();
    await expect(page.locator('a[href="/vendor-admin"], a[href="/super-duper-admin"], a[href="/admin"], a[href="/super-admin"]')).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Staff access" })).toHaveCount(0);
  }
  for (const path of ["/admin", "/super-admin"]) {
    expect((await page.goto(path))?.status()).toBe(404);
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0);
  }
});

test("staff logins enforce the role for each direct dashboard URL", async ({ page, context }) => {
  const password = process.env.SHOP_ADMIN_PASSWORD;
  const superPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error("Set SHOP_ADMIN_PASSWORD for the seeded shop before running this test.");
  if (!superPassword) throw new Error("Set SUPER_ADMIN_PASSWORD for the seeded super admin before running this test.");
  const shopEmail = "ember-pizza@tiffinlane.test";
  const superEmail = process.env.SUPER_ADMIN_EMAIL ?? "super@tiffinlane.test";
  const signIn = async (email: string, value: string) => {
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(value);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  };

  await page.setViewportSize({ width: 320, height: 780 });
  const vendorPage = await page.goto("/vendor-admin");
  expect(vendorPage?.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  await expect(page.getByRole("heading", { name: "Shop Admin sign in" })).toBeVisible();
  expect((await context.request.get("/api/v1/admin/dashboard")).status()).toBe(401);
  await signIn(shopEmail, password);
  await expect(page.getByRole("heading", { name: "Ember & Crust" })).toBeVisible();
  const session = (await context.cookies()).find((cookie) => cookie.name === "tl_session");
  expect(session).toMatchObject({ httpOnly: true, sameSite: "Lax" });

  const superPage = await page.goto("/super-duper-admin");
  expect(superPage?.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  await expect(page.getByRole("heading", { name: "Super Admin sign in" })).toBeVisible();
  await signIn(shopEmail, password);
  await expect(page.getByText("Email or password is incorrect.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Appearance", exact: true })).toHaveCount(0);
  expect((await context.request.get("/api/v1/admin/dashboard?expected_role=super_admin")).status()).toBe(403);
  expect((await context.request.get("/api/v1/admin/themes")).status()).toBe(403);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.goto("/account");
  await expect(page.getByRole("link", { name: "Go back" })).toHaveAttribute("href", "/vendor-admin");
  await page.getByRole("link", { name: "Go back" }).click();
  await expect(page).toHaveURL(/\/vendor-admin$/);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  expect((await context.cookies()).find((cookie) => cookie.name === "tl_session")).toBeUndefined();

  await page.goto("/super-duper-admin");
  await expect(page.getByRole("heading", { name: "Super Admin sign in" })).toBeVisible();
  await signIn(superEmail, superPassword);
  await expect(page.getByRole("heading", { name: "Super Admin", exact: true })).toBeVisible();
  await page.goto("/account");
  await expect(page.getByRole("link", { name: "Go back" })).toHaveAttribute("href", "/super-duper-admin");
  await page.getByRole("link", { name: "Go back" }).click();
  await expect(page).toHaveURL(/\/super-duper-admin$/);
  await page.goto("/vendor-admin");
  await expect(page.getByRole("heading", { name: "Shop Admin sign in" })).toBeVisible();
  await signIn(superEmail, superPassword);
  await expect(page.getByText("Email or password is incorrect.")).toBeVisible();
  await expect(page.getByRole("group", { name: "Dashboard sections" })).toHaveCount(0);
  expect((await context.request.get("/api/v1/admin/dashboard?expected_role=shop_admin")).status()).toBe(403);
});

test("service worker excludes cart and admin API responses from its cache", async ({ page }) => {
  await page.goto("/");
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const paths = await page.evaluate(async () => {
    const [cart, dashboard] = await Promise.all([
      fetch("/api/v1/cart"),
      fetch("/api/v1/admin/dashboard"),
    ]);
    if (cart.status !== 200 || dashboard.status !== 401) {
      throw new Error("Expected a public cart response and a protected dashboard response.");
    }
    const names = (await caches.keys()).filter((name) => name.startsWith("tiffin-lane-public-"));
    const requests = await Promise.all(names.map(async (name) => (await caches.open(name)).keys()));
    return requests.flat().map((request) => new URL(request.url).pathname).sort();
  });
  expect(paths).toEqual(["/menu-sheet.webp", "/offline.html"]);
});
