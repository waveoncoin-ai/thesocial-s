const CACHE = "the-socials-public-v6";
const ASSETS = ["/offline.html", "/menu-sheet.webp", "/the-socials-logo.png", "/social-alert.wav", "/pwa-icon/192"];

self.addEventListener("install", (event) => {
  // A slow picture or a failed offline asset must never prevent push registration.
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => (key.startsWith("tiffin-lane-public-") || key.startsWith("the-socials-public-")) && key !== CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
      .then(() => caches.open(CACHE))
      .then(cache => Promise.allSettled(ASSETS.map(path => cache.add(
        new Request(path, { signal: AbortSignal.timeout(4000) })
      ))))
      .catch(() => {})
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || request.headers.has("range") || url.origin !== self.location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/_next/")) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match("/offline.html")));
  } else if (ASSETS.includes(url.pathname) || url.pathname.startsWith("/pwa-icon/")) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
  }
});

function orderLink(path) {
  if (path === "/admin" || path === "/vendor-admin") return "/vendor-admin";
  return typeof path === "string" && /^\/orders(?:\/[a-f0-9]{32})?$/.test(path) ? path : "/orders";
}

const acceptedAlert = ["Your order was accepted", "The kitchen accepted your order."];
const orderAlerts = new Map([
  ["new_order", ["New order received", "Open The Social’s to view the order."]],
  ["accepted", acceptedAlert],
  ["preparing", acceptedAlert],
  ["ready", ["Your order is ready", "Open The Social’s for pickup details."]],
  ["completed", ["Your order has been collected", "Your order is complete."]],
]);

async function pushNotice(data) {
  if (data) {
    try {
      const { id, kind, href, nonce, createdAt } = data.json();
      if (kind === "test" && typeof nonce === "string" && /^[a-f0-9]{32}$/.test(nonce)) {
        return { nonce, href, title: "The Social's · Test alert", message: "Background order alerts are working on this device." };
      }
      const copy = orderAlerts.get(kind);
      if (copy && Number.isSafeInteger(id) && id > 0) {
        return { id, href, createdAt, title: copy[0], message: copy[1] };
      }
    } catch {
      // Use the generic alert for an unreadable payload.
    }
    return;
  }

  // A wake-up without an encrypted payload must still display immediately.
  // Never wait on an authenticated request or replay an old unread notification.
  return undefined;
}

async function showAlert(notice, fromTab = false) {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true }).catch(() => []);
    const focused = !notice?.nonce && clients.some(client => client.focused && client.visibilityState === "visible");
    if (fromTab && focused) return;
    const tag = notice?.nonce ? `test-${notice.nonce}` : notice ? `order-event-${notice.id}` : "socials-order-updates";
    // The same event can arrive through the live stream and through Web Push.
    // A stable tag replaces the banner quietly if it is already on screen.
    if (fromTab && (await self.registration.getNotifications({ tag })).length) return;
    await self.registration.showNotification(notice?.title ?? "The Social’s", {
      body: notice?.message ?? "Open the app to check order updates.",
      icon: "/pwa-icon/192",
      badge: "/pwa-icon/192",
      tag,
      data: { href: orderLink(notice?.href), id: notice?.id },
      // The operating system decides whether to make a sound. Never suppress
      // it based on a possibly stale focus state (e.g. a locked phone).
      silent: false,
      renotify: false,
      ...(Number.isFinite(notice?.createdAt) ? { timestamp: notice.createdAt } : {}),
    });
    // A service worker cannot play media. Ask one running window to play the
    // opted-in voice clip. A closed or suspended app still gets the system tone.
    if (notice && (!Number.isFinite(notice.createdAt) || Date.now() - notice.createdAt <= 15000)) {
      const target = clients.find(client => client.focused && client.visibilityState === "visible") ?? clients[0];
      target?.postMessage({ type: "social-sound", tag, sentAt: Date.now(), createdAt: notice.createdAt });
    }
    if (notice?.nonce) {
      // Acknowledge only after the OS notification request succeeds. Display never depends on the tunnel.
      await fetch("/api/v1/notifications/test/received", {
        method: "POST", credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(5000),
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nonce: notice.nonce }),
      }).catch(() => {});
    }
}

self.addEventListener("push", event => {
  event.waitUntil(pushNotice(event.data).then(notice => showAlert(notice)));
});

self.addEventListener("message", event => {
  if (event.origin !== self.location.origin || event.data?.type !== "background-order") return;
  const { id, kind, href, createdAt } = event.data;
  const copy = orderAlerts.get(kind);
  if (!copy || !Number.isSafeInteger(id) || id < 1) return;
  if (Number.isFinite(createdAt) && Date.now() - createdAt > 15000) return;
  event.waitUntil(showAlert({ id, href, createdAt, title: copy[0], message: copy[1] }, true));
});

self.addEventListener("pushsubscriptionchange", event => {
  if (!event.oldSubscription) return;
  event.waitUntil((async () => {
    const previous = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(event.oldSubscription.endpoint));
    const device = Array.from(new Uint8Array(previous), byte => byte.toString(16).padStart(2, "0")).join("");
    const response = await fetch("/api/v1/notifications", { credentials: "same-origin", cache: "no-store" });
    if (!response.ok || (await response.json()).push_device !== device) return;
    const subscription = event.newSubscription ?? (await self.registration.pushManager.getSubscription()) ??
      (event.oldSubscription.options.applicationServerKey ? await self.registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: event.oldSubscription.options.applicationServerKey,
      }) : null);
    if (!subscription) return;
    await fetch("/api/v1/notifications/subscription", {
      method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...subscription.toJSON(), previous_device: device }),
    });
  })().catch(() => {}));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { id, href: path } = event.notification.data ?? {};
  const href = new URL(orderLink(path), self.location.origin).href;
  if (Number.isSafeInteger(id) && id > 0) {
    event.waitUntil(fetch(`/api/v1/notifications/${id}/read`, {
      method: "POST", credentials: "same-origin", cache: "no-store",
    }).catch(() => {}));
  }
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const client = clients.find(item => item.url === href);
    if (client) return client.focus();
    const app = clients.find(item => item.focused) ?? clients[0];
    const navigated = await app?.navigate(href).catch(() => null);
    return navigated ? navigated.focus() : self.clients.openWindow(href);
  })());
});
