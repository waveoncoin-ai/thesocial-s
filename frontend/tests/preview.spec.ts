import { test, expect } from "@playwright/test";

test("menu starts before branding returns, shares requests and recovers from a failure", async ({ page }) => {
  const release = Promise.withResolvers<void>();
  let reads = 0;
  await page.route("**/api/v1/storefront", async route => {
    await release.promise;
    await route.continue();
  });
  await page.route("**/api/v1/shops", async route => {
    reads++;
    if (reads === 1) await route.fulfill({ status: 503, json: { detail: "Offline" } });
    else await route.continue();
  });
  try {
    await page.goto("/shops", { waitUntil: "domcontentloaded" });
    await expect.poll(() => reads).toBe(1);
  } finally { release.resolve(); }
  const problem = page.getByRole("alert").filter({hasText:"Menus could not refresh"});
  await expect(problem).toBeVisible();
  const retry = problem.getByRole("button", { name: "Try again" });
  await retry.focus();
  await page.keyboard.down("Space");
  await expect(retry).toHaveCSS("filter", "brightness(0.85)");
  await page.keyboard.up("Space");
  await expect(page.locator(".kitchen-dish-card").first()).toBeVisible();
  await expect(problem).toHaveCount(0);
  expect(reads).toBe(2);
});

test("public asset caching leaves private requests and service worker updates fresh", async ({ request }) => {
  const logo = await request.get("/the-socials-logo.png");
  expect(logo.ok()).toBeTruthy();
  expect(logo.headers()["cache-control"]).toContain("max-age=86400");
  const cart = await request.get("/api/v1/cart");
  expect(cart.headers()["cache-control"]).toContain("no-store");
  const sw = await request.get("/sw.js");
  expect(sw.headers()["cache-control"]).toContain("no-cache");
});

test("light festival buttons receive dark text when contrast is insufficient", async ({ page }) => {
  await page.route("**/api/v1/storefront", async route => {
    const response = await route.fetch();
    const data = await response.json();
    Object.assign(data.theme.tokens, {primary:"#ffffee", "primary-foreground":"#ffffff"});
    await route.fulfill({response, json:data});
  });
  await page.goto("/shops");
  await expect.poll(() => page.locator(".app-shell").evaluate(el =>
    getComputedStyle(el).getPropertyValue("--primary-foreground").trim())).toBe("#000000");
});
