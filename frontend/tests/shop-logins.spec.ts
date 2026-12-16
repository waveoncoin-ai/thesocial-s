import { expect, test } from "@playwright/test";

test("super admin sets a shop login and its owner replaces the password", async ({ page, browser, baseURL }) => {
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error("Set SUPER_ADMIN_PASSWORD for the test database.");
  const shopName = `Spice Route ${Date.now()}`;
  const email = `owner-${Date.now()}@example.test`;
  const initial = "Z7!m2AbX";
  const replacement = "Replacement browser password 456";
  const ownerContext = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  const owner = await ownerContext.newPage();
  try {
    const signedIn = await page.request.post("/api/v1/auth/admin", {
      data: { email: process.env.SUPER_ADMIN_EMAIL ?? "super@tiffinlane.test", password },
    });
    expect(signedIn.ok()).toBeTruthy();
    await page.goto("/super-duper-admin");
    await page.getByRole("button", { name: "Shops", exact: true }).click();
    await page.getByRole("button", { name: "Add a shop" }).click();
    await expect(page.getByLabel(/prep (time|minutes)/i)).toHaveCount(0);
    await page.getByLabel("Shop name").fill(shopName);
    await page.getByLabel("Cuisine").fill("Indian");
    await page.getByLabel("Stand number").fill("B04");
    await page.getByLabel("Login email").fill(email);
    const initialPassword = page.getByLabel("Initial password");
    for (const invalid of ["abc1234", "abc123456"]) {
      await initialPassword.fill(invalid);
      expect(await initialPassword.evaluate((input: HTMLInputElement) => input.validity.patternMismatch)).toBe(true);
    }
    await initialPassword.fill(initial);
    await page.getByRole("button", { name: "Create shop" }).click();
    await expect(page.getByText(email, { exact: true })).toBeVisible();

    await owner.goto("/vendor-admin");
    await owner.getByLabel("Email", { exact: true }).fill(email);
    await owner.getByLabel("Password", { exact: true }).fill(initial);
    await owner.getByRole("button", { name: "Sign in" }).click();
    await expect(owner.getByText("Change your initial password", { exact: true })).toBeVisible();
    await owner.getByLabel("Current password").fill(initial);
    await owner.getByLabel("New password", { exact: true }).fill(replacement);
    await owner.getByLabel("Confirm new password").fill("Different fixture password");
    await owner.getByRole("button", { name: "Update password" }).click();
    await expect(owner.getByText(/The new passwords don.t match/)).toBeVisible();
    await owner.getByLabel("Confirm new password").fill(replacement);
    await owner.getByRole("button", { name: "Update password" }).click();
    await expect(owner.getByRole("heading", { level: 1, name: shopName })).toBeVisible();
    await owner.getByRole("button", { name: "Sign out" }).click();
    await expect(owner).toHaveURL(/\/$/);
    await owner.goto("/vendor-admin");
    await owner.getByLabel("Email", { exact: true }).fill(email);
    await owner.getByLabel("Password", { exact: true }).fill(replacement);
    await owner.getByRole("button", { name: "Sign in" }).click();
    await expect(owner.getByRole("heading", { level: 1, name: shopName })).toBeVisible();
  } finally {
    await ownerContext.close();
  }
});
