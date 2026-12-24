import { expect, type APIRequestContext } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { legalPayload } from "../lib/legal";

export async function readEmailCode(email: string) {
  const mailbox = process.env.PLAYWRIGHT_MAIL_DIR;
  if (!mailbox) throw new Error("Set PLAYWRIGHT_MAIL_DIR to the browser test server's mailbox.");
  const key = createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
  const filename = join(mailbox, key + ".txt");
  let code = "";
  await expect.poll(async () => {
    try {
      code = (await readFile(filename, "ascii")).trim();
      return code;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return "";
    }
  }).toMatch(/^\d{6}$/);
  await unlink(filename);
  return code;
}

export async function signInCustomer(
  request: APIRequestContext,
  email: string,
  name = "Test Customer",
  phone = "9876543210",
) {
  const path = "/api/v1/auth/email-code";
  const issued = await request.post(path, { data: { email, name, phone, ...legalPayload(true) } });
  expect(issued.ok()).toBeTruthy();
  expect(await issued.json()).toEqual({ expires_in: 300 });
  const verified = await request.post(`${path}/verify`, {
    data: { email, code: await readEmailCode(email), name, phone, ...legalPayload(true) },
  });
  expect(verified.ok()).toBeTruthy();
}
