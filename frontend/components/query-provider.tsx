"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { clearPrivateQueries, sessionChannelName, sessionTabToken } from "@/lib/queries";

export function AppQueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 15 * 60_000,
        retry: false,
        refetchOnWindowFocus: false,
      },
    },
  }));
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    let channel: BroadcastChannel;
    try { channel = new BroadcastChannel(sessionChannelName); } catch { return; }
    channel.onmessage = event => {
      if (typeof event.data !== "string" || event.data === sessionTabToken) return;
      clearPrivateQueries(client);
      // Drop the previous identity immediately and authenticate again.
      void client.resetQueries({ queryKey: ["user"], exact: true });
    };
    return () => channel.close();
  }, [client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
