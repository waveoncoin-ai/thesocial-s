import { expect, test } from "@playwright/test";
import { readEmailCode } from "./test-mail";

test("mobile navbar opens account settings and returns there after sign-in", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/");

  const header = page.getByRole("banner");
  const logo = header.locator("img");
  const account = header.getByRole("button", { name: "Account", exact: true });
  await expect(logo).toHaveAttribute("src", "/the-socials-logo.png");
  await expect.poll(() => logo.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(header.getByRole("link", { name: / home$/i })).toHaveAttribute("href", "/");
  await expect(account).toBeVisible();
  const logoBounds = (await logo.boundingBox())!;
  const accountBounds = (await account.boundingBox())!;
  expect(logoBounds.x).toBeLessThan(24);
  expect(accountBounds.x + accountBounds.width).toBeGreaterThan(296);
  expect(accountBounds.height).toBeGreaterThanOrEqual(44);

  await account.press("ArrowDown");
  const accountMenu = page.getByRole("menu");
  await expect(accountMenu.getByRole("menuitem", { name: "Account settings" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(accountMenu.getByRole("menuitem", { name: "My orders" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(account).toHaveAttribute("aria-expanded", "false");
  await expect(account).toBeFocused();

  await account.tap();
  const accountSettings = accountMenu.getByRole("menuitem", { name: "Account settings" });
  await expect(accountSettings).toBeVisible();
  const menuBounds = (await accountMenu.boundingBox())!;
  expect(menuBounds.x).toBeGreaterThanOrEqual(0);
  expect(menuBounds.x + menuBounds.width).toBeLessThanOrEqual(320);
  expect(menuBounds.y).toBeGreaterThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await accountSettings.tap();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole("heading", { name: "Account settings" })).toBeVisible();
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByRole("textbox", { name: "Full Name" }).fill("Account Tester");
  await page.getByRole("textbox", { name: "Phone number" }).fill("9876543210");
  await page.getByRole("textbox", { name: "Email address" }).fill("account@example.com");
  await page.getByRole("checkbox", { name: /I agree to the Terms/ }).check();
  await page.getByRole("button", { name: "Send verification code" }).click();
  await page.getByRole("textbox", { name: "Verification code" }).fill(await readEmailCode("account@example.com"));
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByText("account@example.com")).toBeVisible();
  await expect(page.getByText("+91 98765 43210")).toBeVisible();
  await account.tap();
  await accountMenu.getByRole("menuitem", { name: "My orders" }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await page.goto("/account");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(page.getByText("account@example.com")).toHaveCount(0);
});
