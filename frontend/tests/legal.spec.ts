import { expect, test } from "@playwright/test";
import { legalPages, LEGAL_VERSION } from "../lib/legal";
import { readEmailCode } from "./test-mail";

test("legal policies are public, mobile friendly and required at customer sign-in", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  for (const policy of legalPages) {
    await page.goto(policy.href);
    await expect(page.getByRole("heading", { name: policy.title, exact: true })).toBeVisible();
    await expect(page.getByText(`Version: ${LEGAL_VERSION}`, { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
  await page.goto("/login?next=account");
  await page.getByRole("textbox", { name: "Full Name" }).fill("Legal Tester");
  await page.getByRole("textbox", { name: "Phone number" }).fill("9876543210");
  await page.getByRole("textbox", { name: "Email address" }).fill("legal-browser@example.com");
  const consent = page.getByRole("checkbox", { name: /I agree to the Terms/ });
  const send = page.getByRole("button", { name: "Send verification code" });
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  const popup = page.waitForEvent("popup");
  await page.locator(".legal-consent").getByRole("link", { name: "Privacy Policy" }).click();
  const policy = await popup;
  await expect(policy.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
  await policy.close();
  await expect(page.getByRole("textbox", { name: "Email address" })).toHaveValue("legal-browser@example.com");
  await consent.check();
  await expect(send).toBeEnabled();
  await send.click();
  await page.getByRole("textbox", { name: "Verification code" }).fill(await readEmailCode("legal-browser@example.com"));
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page).toHaveURL(/\/account$/);
  const me = await page.context().request.get("/api/v1/auth/me");
  expect(me.ok()).toBeTruthy();
  const user = await me.json();
  expect(user.legal_version).toBe(LEGAL_VERSION);
  expect(user.legal_accepted_at).toBeTruthy();
});
