"use client";

import { QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const CartClientContext = createContext<QueryClient | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: {
      queries: { gcTime: 15 * 60_000, retry: false, refetchOnWindowFocus: false },
    },
  }));

  useEffect(() => {
    client.mount();
    return () => client.unmount();
  }, [client]);

  return <CartClientContext.Provider value={client}>{children}</CartClientContext.Provider>;
}

export function useCartClient() {
  const client = useContext(CartClientContext);
  if (!client) throw new Error("CartProvider is missing");
  return client;
}
