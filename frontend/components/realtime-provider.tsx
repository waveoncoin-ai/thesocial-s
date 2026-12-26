"use client";

import { notifyManager, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { useUser } from "@/lib/queries";
import { useCartClient } from "./cart-provider";

const LiveContext = createContext(false);
export const useRealtimeConnected = () => useContext(LiveContext);

const catalogKeys = ["storefront", "directory", "shop", "search", "dashboard", "analytics", "themes", "admin-cravings"];
const orderKeys = ["order", "orders", "dashboard", "analytics", "order-notifications"];

function socketUrl() {
  const url = new URL(process.env.NEXT_PUBLIC_REALTIME_ORIGIN || window.location.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/api/v1/realtime/ws";
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const cartClient = useCartClient();
  const user = useUser();
  const [connected, setConnected] = useState(false);
  const cartRefresh = useRef(false);
  const firstHandshake = useRef(true);
  const identity = user.data ? `${user.data.role}:${user.data.email}:${user.data.phone}:${user.data.shop_id}:${user.data.password_change_required}` : "guest";
  const authenticated = !!user.data && !user.data.password_change_required;
  const busy = () => !!cartClient.getQueryData<unknown[]>(["cart-pending-adds"])?.length
    || !!cartClient.getQueryData<number>(["cart-syncing-lines"]);
  useEffect(() => cartClient.getQueryCache().subscribe(() => {
    if (cartRefresh.current && !busy()) {
      cartRefresh.current = false;
      // Let pending-add and optimistic quantity notifications finish first.
      queueMicrotask(() => void cartClient.invalidateQueries({ queryKey: ["cart"] }));
    }
  }), [cartClient]);

  useEffect(() => {
    if (user.isPending || !("WebSocket" in window)) return;
    const started = performance.now();
    let stopped = false;
    let socket: WebSocket | undefined;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setInterval> | undefined;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    let lastMessage = 0;
    let retries = 0;
    let ready = false;
    let connecting = false;
    const keys = new Set<string>();
    let refreshCart = false;

    const flush = () => {
      debounce = undefined;
      const changed = [...keys];
      keys.clear();
      const shouldReadCart = refreshCart;
      refreshCart = false;
      notifyManager.batch(() => {
        // Inactive queries are marked stale, active ones are fetched immediately.
        for (const key of changed) {
          const filter = { queryKey: [key] };
          // Even an initial fetch may have started before the change committed.
          // Cancel it before re-reading so an older response cannot win the race.
          void client.cancelQueries(filter).then(() => client.invalidateQueries(filter));
        }
        if (shouldReadCart) {
          if (busy()) cartRefresh.current = true;
          else void cartClient.invalidateQueries({ queryKey: ["cart"] });
        }
      });
    };
    const queue = (kind: string) => {
      if (kind === "catalog" || kind === "resync") {
        catalogKeys.forEach(key => keys.add(key));
        refreshCart = true;
      }
      if (kind === "order" || kind === "resync") orderKeys.forEach(key => keys.add(key));
      if (kind === "inbox") keys.add("order-notifications");
      if (!debounce) debounce = setTimeout(flush, 35);
    };
    const retry = () => {
      if (stopped || reconnectTimer) return;
      const delay = Math.min(30_000, 700 * 2 ** Math.min(retries++, 6)) + Math.random() * 400;
      reconnectTimer = setTimeout(() => { reconnectTimer = undefined; void connect(); }, delay);
    };
    async function connect() {
      if (stopped || connecting || socket || !navigator.onLine) return;
      connecting = true;
      let ticket: string | null = null;
      try {
        if (authenticated) {
          ticket = (await api<{ ticket: string | null }>("/realtime/ticket", "POST", {}, AbortSignal.timeout(10_000))).ticket;
          if (!ticket) {
            void client.invalidateQueries({ queryKey: ["user"] });
            throw new Error("Realtime session unavailable");
          }
        }
        if (stopped) return;
        const current = new WebSocket(socketUrl());
        socket = current;
        ready = false;
        lastMessage = Date.now();
        current.onopen = () => current.send(JSON.stringify({ ticket }));
        current.onmessage = event => {
          if (stopped || socket !== current) return;
          lastMessage = Date.now();
          try {
            const kind = JSON.parse(event.data).type;
            if (kind === "ready") {
              ready = true;
              // A quick first handshake already overlaps the initial HTTP reads.
              // Always catch up after a delay, reconnect or identity change.
              if (!firstHandshake.current || retries || performance.now() - started > 2000) queue("resync");
              firstHandshake.current = false;
              retries = 0;
              setConnected(true);
            } else if (["catalog", "order", "inbox", "resync"].includes(kind)) queue(kind);
          } catch { /* Ignore malformed/unrecognized messages. */ }
        };
        current.onerror = () => current.close();
        current.onclose = event => {
          if (stopped || socket !== current) return;
          socket = undefined;
          ready = false;
          setConnected(false);
          if (event.code === 4401) void client.invalidateQueries({ queryKey: ["user"] });
          retry();
        };
      } catch { retry(); }
      finally { connecting = false; }
    }
    const resume = () => {
      if (document.visibilityState !== "visible") return;
      queue("resync");
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = undefined; }
      if (socket && Date.now() - lastMessage > 45_000) socket.close();
      else if (!socket) void connect();
    };
    const offline = () => socket?.close();
    watchdog = setInterval(() => {
      if (socket && Date.now() - lastMessage > 45_000) socket.close();
      if (!ready && !socket && !reconnectTimer) void connect();
    }, 10_000);
    window.addEventListener("online", resume);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", resume);
    void connect();
    return () => {
      stopped = true;
      clearTimeout(reconnectTimer);
      clearInterval(watchdog);
      clearTimeout(debounce);
      socket?.close();
      setConnected(false);
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [client, cartClient, identity, authenticated, user.isPending]);

  // If the network, deployment or browser cannot keep a socket open, do not
  // leave menus permanently stale. Only currently displayed queries are fetched.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      for (const key of catalogKeys) void client.invalidateQueries({ queryKey: [key] });
      if (busy()) cartRefresh.current = true;
      else void cartClient.invalidateQueries({ queryKey: ["cart"] });
    }, connected ? 60_000 : 12_000);
    return () => clearInterval(timer);
  }, [client, cartClient, connected]);

  return <LiveContext.Provider value={connected}>{children}</LiveContext.Provider>;
}
