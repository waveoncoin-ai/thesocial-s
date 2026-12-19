import { expect, test, type Page } from "@playwright/test";
import { signInCustomer } from "./test-mail";
import { randomUUID } from "node:crypto";

const prefix = "/api/v1";

async function enableSound(page: Page) {
  await page.getByRole("button", { name: /^Notifications/ }).click();
  await expect(page.getByRole("button", { name: "Enable browser alerts" })).toBeVisible();
  await page.getByRole("switch", { name: /sound/i }).click();
  await expect(page.getByRole("dialog", { name: "Notifications" })
    .getByText("The Social sound is on in this app.")).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
}

function soundCount(page: Page) {
  return page.evaluate(() => Number(document.documentElement.dataset.spokenAlerts ?? 0));
}

test("Chrome accepts background order notifications with the app tab closed", async ({ page, context, baseURL }) => {
  if (!baseURL) throw new Error("Set the local preview URL.");
  await context.grantPermissions(["notifications"]);
  const bridge = await context.newPage();
  const connection = await context.newCDPSession(bridge);
  const registration = new Promise<string>(resolve => {
    connection.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
      const worker = registrations.find(item => item.scopeURL === new URL("/", baseURL).href && !item.isDeleted);
      if (worker) resolve(worker.registrationId);
    });
  });
  await connection.send("ServiceWorker.enable");
  await page.goto("/");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  const registrationId = await registration;
  const [worker] = context.serviceWorkers();
  type Alert = { title: string; silent: boolean; href: string };
  type WorkerScope = typeof globalThis & {
    registration: ServiceWorkerRegistration;
    clients: { matchAll(options: { type: "window"; includeUncontrolled: boolean }): Promise<unknown[]> };
    acceptedNotifications: Alert[];
  };
  await worker.evaluate(() => {
    const scope = globalThis as WorkerScope;
    scope.acceptedNotifications = [];
    const show = scope.registration.showNotification.bind(scope.registration);
    scope.registration.showNotification = async (title, options) => {
      await show(title, options);
      scope.acceptedNotifications.push({ title, silent: options?.silent === true, href: options?.data.href });
    };
  });
  await page.close();
  expect(await worker.evaluate(async () => {
    const scope = globalThis as WorkerScope;
    return (await scope.clients.matchAll({ type: "window", includeUncontrolled: true })).length;
  })).toBe(0);
  await worker.evaluate(() => {
    const event = new MessageEvent("message", {
      origin: location.origin, data: { type: "background-order", id: 20, kind: "preparing", href: "/orders" },
    });
    return new Promise<void>(resolve => {
      Object.assign(event, { waitUntil: (promise: Promise<void>) => promise.then(resolve) });
      dispatchEvent(event);
    });
  });
  await context.setOffline(true);
  try {
    for (const notice of [
      { id: 21, kind: "new_order", href: "/vendor-admin" },
      { id: 22, kind: "ready", href: `/orders/${"a".repeat(32)}` },
      { kind: "test", nonce: "b".repeat(32), href: "/admin" },
    ]) {
      await connection.send("ServiceWorker.deliverPushMessage", {
        origin: new URL(baseURL).origin, registrationId, data: JSON.stringify(notice),
      });
    }
  } finally {
    await context.setOffline(false);
  }

  await expect.poll(() => worker.evaluate(() => {
    const scope = globalThis as WorkerScope;
    return scope.acceptedNotifications.slice().sort((a, b) => a.title.localeCompare(b.title));
  })).toEqual([
    { title: "New order received", silent: false, href: "/vendor-admin" },
    { title: "The Social's · Test alert", silent: false, href: "/vendor-admin" },
    { title: "Your order is ready", silent: false, href: `/orders/${"a".repeat(32)}` },
    { title: "Your order was accepted", silent: false, href: "/orders" },
  ]);
});

test("an opted-in phone reconnects after login and can schedule a server push", async ({ page, context }) => {
  await context.grantPermissions(["notifications"]);
  const signIn = async () => {
    const email = "notification-reconnect@example.com";
    await signInCustomer(context.request, email);
  };
  await signIn();
  // Replace only the external push provider. Use real cookies, service worker and subscription API.
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = async function () {
      await play.call(this);
      if (this.src.endsWith("/social-alert.wav") && !this.paused && this.duration > 0) {
        document.documentElement.dataset.spokenAlerts = String(Number(document.documentElement.dataset.spokenAlerts ?? 0) + 1);
      }
    };
    const subscription = {
      options: { applicationServerKey: null as ArrayBuffer | null },
      endpoint: "https://fcm.googleapis.com/fcm/send/mock-phone",
      toJSON: () => ({
        endpoint: subscription.endpoint,
        keys: { auth: "BTBZMqHH6r4Tts7J_aSIgg", p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4" },
      }),
      unsubscribe: async () => { localStorage.removeItem("test-device"); return true; },
    };
    Object.defineProperty(PushManager.prototype, "subscribe", { value: async (opts: PushSubscriptionOptionsInit) => {
      subscription.options.applicationServerKey = (opts.applicationServerKey as Uint8Array).buffer as ArrayBuffer;
      localStorage.setItem("test-device", JSON.stringify(Array.from(new Uint8Array(subscription.options.applicationServerKey))));
      return subscription;
    } });
    Object.defineProperty(PushManager.prototype, "getSubscription", { value: async () => {
      const saved = localStorage.getItem("test-device");
      if (!saved) return null;
      subscription.options.applicationServerKey = new Uint8Array(JSON.parse(saved)).buffer;
      return subscription;
    } });
  });
  await page.goto("/orders");
  await page.getByRole("button", { name: /^Notifications/ }).click();
  await page.getByRole("button", { name: "Enable browser alerts" }).click();
  const testButton = page.getByRole("button", { name: "Test in 10 seconds" });
  await expect(testButton).toBeVisible();
  await page.getByRole("switch", { name: /sound/i }).click();
  await expect.poll(() => soundCount(page)).toBe(1);
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(async () => {
    const scope = globalThis as typeof globalThis & {
      clients: { matchAll(options: { type: "window"; includeUncontrolled: boolean }): Promise<Window[]> };
    };
    const [client] = await scope.clients.matchAll({ type: "window", includeUncontrolled: true });
    const event = { type: "social-sound", tag: "test-1", sentAt: Date.now() };
    client.postMessage(event);
    client.postMessage(event);
  });
  await expect.poll(() => soundCount(page)).toBe(2);
  await signIn();
  expect((await (await context.request.get(`${prefix}/notifications`)).json()).subscribed).toBe(false);
  await page.reload();
  await page.getByRole("button", { name: /^Notifications/ }).click();
  await testButton.click();
  await expect(page.getByText(/Switch to another app now/)).toBeVisible();
  await page.getByRole("button", { name: "Turn off", exact: true }).click();
  await expect(page.getByRole("button", { name: "Enable browser alerts" })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /^Notifications/ }).click();
  await expect(page.getByRole("button", { name: "Enable browser alerts" })).toBeVisible();
  expect((await (await context.request.get(`${prefix}/notifications`)).json()).subscribed).toBe(false);
});

test("vendor and customer receive live alerts with the Social sound", async ({ page, browser, baseURL }) => {
  const password = process.env.SHOP_ADMIN_PASSWORD;
  if (!password) throw new Error("Set SHOP_ADMIN_PASSWORD before running this test.");
  const vendorContext = await browser.newContext({ baseURL, viewport: { width: 320, height: 780 } });
  async function observeSound(target: Page) {
    await target.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = async function () {
        await play.call(this);
        if (this.src.endsWith("/social-alert.wav") && !this.paused && this.duration > 0) {
          document.documentElement.dataset.spokenAlerts = String(Number(document.documentElement.dataset.spokenAlerts ?? 0) + 1);
        }
      };
    });
  }
  try {
    const vendor = await vendorContext.newPage();
    await observeSound(vendor);
    await observeSound(page);
    await page.route("**/api/v1/storefront", async route => {
      const upstream = await route.fetch();
      const body = await upstream.json();
      body.theme.tokens.primary = "#235aa4";
      body.theme.tokens["primary-foreground"] = "#ffffff";
      await route.fulfill({ response: upstream, json: body });
    });
    const member = page.context().request;
    const email = "notification-flow@example.com";
    await signInCustomer(member, email);
    const signedIn = await vendorContext.request.post(`${prefix}/auth/admin`, {
      data: { email: "ember-pizza@tiffinlane.test", password },
    });
    expect(signedIn.ok()).toBeTruthy();

    for (const [screen, path] of [[page, "/orders"], [vendor, "/vendor-admin"]] as const) {
      const stream = screen.waitForResponse(response => response.url().endsWith("/notifications/stream") && response.ok());
      await screen.goto(path);
      await stream;
      await enableSound(screen);
    }
    const vendorInbox = await vendorContext.request.get(`${prefix}/notifications`);
    const startingUnread = (await vendorInbox.json()).unread;
    await page.bringToFront();
    await vendor.evaluate(() => { document.hasFocus = () => false; });
    const cart = await member.post(`${prefix}/cart/items`, { data: { product_id: "ember-pizza-1" } });
    const checkout = await member.post(`${prefix}/checkout/upi`, {
      data: { key: randomUUID(), expected_total: (await cart.json()).total, shop_id: "ember-pizza" },
    });
    expect(checkout.ok()).toBeTruthy();
    const order = await checkout.json();
    await expect(vendor.getByRole("button", { name: `Notifications, ${startingUnread + 1} unread` })).toBeVisible({ timeout: 6000 });
    await expect.poll(() => soundCount(vendor)).toBe(2);
    await vendor.getByRole("button", { name: /^Notifications/ }).click();
    const inbox = vendor.getByRole("dialog", { name: "Notifications" });
    await inbox.getByRole("button", { name: "Play test sound" }).click();
    await expect.poll(() => soundCount(vendor)).toBe(3);
    await expect(inbox.getByRole("link", { name: /New order received/ }).first()).toContainText(String(order.order_number).padStart(3, "0"));
    expect(await inbox.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
    await inbox.getByRole("button", { name: "Mark all as read" }).click();
    await expect(inbox.getByRole("button", { name: "Mark all as read" })).toHaveCount(0);

    await page.bringToFront();
    const ticket = `${prefix}/admin/orders/${order.shops[0].id}`;
    let expectedSounds = await soundCount(page);
    const confirmed = await vendorContext.request.post(ticket + "/confirm-upi", {
      data: { bank_reference: randomUUID().replaceAll("-", "") },
    });
    expect(confirmed.ok()).toBeTruthy();
    expect((await confirmed.json()).status).toBe("accepted");
    await expect(page.getByRole("status").filter({ hasText: /^Order accepted$/ })).toBeVisible();
    await expect.poll(() => soundCount(page)).toBe(++expectedSounds);
    for (const status of ["ready", "completed"]) {
      const update = await vendorContext.request.patch(ticket, { data: { status, pickup_code: order.pickup_code } });
      expect(update.ok()).toBeTruthy();
      if (status === "ready") {
        const readyToast = page.locator("[data-glass-toast]").filter({ hasText: "Your order is ready" });
        await expect(readyToast).toBeVisible();
        await expect(readyToast).toHaveCSS("background-color", "rgb(35, 90, 164)");
        await expect(readyToast).toHaveCSS("color", "rgb(255, 255, 255)");
      }
      expectedSounds += 1;
      await expect.poll(() => soundCount(page)).toBe(expectedSounds);
    }
    await expect(page.getByRole("button", { name: "Notifications, 3 unread" })).toBeVisible();
    await page.getByRole("button", { name: "Notifications, 3 unread" }).click();
    await page.getByRole("dialog", { name: "Notifications" }).getByRole("link", { name: /Your order has been collected/ }).click();
    await expect(page).toHaveURL(new RegExp(`/orders/${order.id}$`));
    await expect(page.getByRole("button", { name: "Notifications, 2 unread" })).toBeVisible();
  } finally {
    await vendorContext.close();
  }
});

test("customer sees the full-screen acceptance once with reduced motion", async ({ page, browser, baseURL }) => {
  const password = process.env.SHOP_ADMIN_PASSWORD;
  if (!password) throw new Error("Set SHOP_ADMIN_PASSWORD before running this test.");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const member = page.context().request;
  const email = "notification-browser@example.com";
  await signInCustomer(member, email);
  const cart = await member.post(`${prefix}/cart/items`, { data: { product_id: "ember-pizza-1" } });
  const created = await member.post(`${prefix}/checkout/upi`, {
    data: { key: randomUUID(), expected_total: (await cart.json()).total, shop_id: "ember-pizza" },
  });
  expect(created.ok()).toBeTruthy();
  const order = await created.json();
  const vendor = await browser.newContext({ baseURL });
  try {
    expect((await vendor.request.post(`${prefix}/auth/admin`, {
      data: { email: "ember-pizza@tiffinlane.test", password },
    })).ok()).toBeTruthy();
    const inboxLoaded = () => page.waitForResponse(response => response.url().endsWith("/notifications") && response.ok());
    await Promise.all([inboxLoaded(), page.goto(`/orders/${order.id}`)]);
    await expect(page.getByRole("heading", { name: "Track your order" })).toBeVisible();
    expect((await vendor.request.post(prefix + "/admin/orders/" + order.shops[0].id + "/confirm-upi", {
      data: { bank_reference: randomUUID().replaceAll("-", "") },
    })).ok()).toBeTruthy();
    const accept = () => vendor.request.patch(`${prefix}/admin/orders/${order.shops[0].id}`, { data: { status: "accepted" } });
    expect((await accept()).ok()).toBeTruthy();
    const confirmation = page.getByRole("status").filter({ hasText: /^Order accepted$/ });
    await expect(confirmation).toBeVisible();
    await expect(confirmation).toHaveCSS("position", "fixed");
    await expect(confirmation).toHaveCSS("animation-name", "none");
    expect(await confirmation.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() });
    await expect(page.locator(".track-card").getByText("Accepted", { exact: true })).toBeVisible();
    expect((await accept()).ok()).toBeTruthy();
    await expect(confirmation).toHaveCount(0);
    await Promise.all([inboxLoaded(), page.reload()]);
    await expect(page.getByRole("button", { name: "Notifications, 1 unread" })).toBeVisible();
    await expect(confirmation).toHaveCount(0);
  } finally {
    await vendor.close();
  }
});


test("old inbox updates do not replay sound when the app resumes", async ({ page, browser, baseURL }) => {
  const password = process.env.SHOP_ADMIN_PASSWORD;
  if (!password) throw new Error("Set SHOP_ADMIN_PASSWORD before running this test.");
  const member = page.context().request;
  await signInCustomer(member, "notification-old-sound@example.com");
  const cart = await member.post(`${prefix}/cart/items`, { data: { product_id: "ember-pizza-1" } });
  const checkout = await member.post(`${prefix}/checkout/upi`, {
    data: { key: randomUUID(), expected_total: (await cart.json()).total, shop_id: "ember-pizza" },
  });
  expect(checkout.ok()).toBeTruthy();
  const order = await checkout.json();
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = async function () {
      await play.call(this);
      if (this.src.endsWith("/social-alert.wav")) {
        document.documentElement.dataset.spokenAlerts = String(Number(document.documentElement.dataset.spokenAlerts ?? 0) + 1);
      }
    };
  });
  const vendor = await browser.newContext({ baseURL });
  try {
    expect((await vendor.request.post(`${prefix}/auth/admin`, {
      data: { email: "ember-pizza@tiffinlane.test", password },
    })).ok()).toBeTruthy();
    await page.goto("/orders");
    await enableSound(page);
    await expect.poll(() => soundCount(page)).toBe(1);
    // Simulate a browser thawing after an old order update was missed.
    await page.route("**/api/v1/notifications", async route => {
      const upstream = await route.fetch();
      const body = await upstream.json();
      body.notifications = body.notifications.map((item: { kind: string; created_at: string }) => item.kind === "accepted"
        ? { ...item, created_at: new Date(Date.now() - 120000).toISOString() } : item);
      await route.fulfill({ response: upstream, json: body });
    });
    const ticket = `${prefix}/admin/orders/${order.shops[0].id}`;
    expect((await vendor.request.post(ticket + "/confirm-upi")).ok()).toBeTruthy();
    expect((await vendor.request.patch(ticket, { data: { status: "accepted" } })).ok()).toBeTruthy();
    await expect(page.getByRole("button", { name: "Notifications, 1 unread" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: /^Order accepted$/ })).toHaveCount(0);
    expect(await soundCount(page)).toBe(1);
    expect((await vendor.request.patch(ticket, { data: { status: "ready" } })).ok()).toBeTruthy();
    await expect.poll(() => soundCount(page)).toBe(2);
  } finally {
    await vendor.close();
  }
});
