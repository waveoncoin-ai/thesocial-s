"use client";

import { QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const cartChannelName = "socials-cart-changed";
const tabToken = Math.random().toString(36).slice(2);
export function broadcastCartChange() {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(cartChannelName);
    channel.postMessage(tabToken);
    channel.close();
  } catch { /* Optional cross-tab refresh must never fail a cart write. */ }
}

const CartClientContext = createContext<QueryClient | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: {
      queries: { gcTime: 15 * 60_000, retry: false, refetchOnWindowFocus: false },
    },
  }));

  useEffect(() => {
    client.mount();
    if (typeof BroadcastChannel === "undefined") return () => client.unmount();
    let channel: BroadcastChannel;
    try { channel = new BroadcastChannel(cartChannelName); }
    catch { return () => client.unmount(); }
    let deferred = false;
    const busy = () => !!client.getQueryData<number>(["cart-syncing-lines"])
      || !!client.getQueryData<unknown[]>(["cart-pending-adds"])?.length;
    const refresh = () => { deferred = false; void client.invalidateQueries({ queryKey: ["cart"] }); };
    channel.onmessage = event => {
      if (event.data === tabToken) return;
      if (busy()) deferred = true;
      else refresh();
    };
    const unsubscribe = client.getQueryCache().subscribe(() => {
      if (deferred && !busy()) { deferred = false; queueMicrotask(refresh); }
    });
    return () => { unsubscribe(); channel.close(); client.unmount(); };
  }, [client]);

  return <CartClientContext.Provider value={client}>{children}</CartClientContext.Provider>;
}

export function useCartClient() {
  const client = useContext(CartClientContext);
  if (!client) throw new Error("CartProvider is missing");
  return client;
}
