"use client";

import { notifyManager, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { broadcastCartChange, useCartClient } from "@/components/cart-provider";
import { toast } from "@/components/liquid-glass/glass-toast";
import { api, ApiError, cartRequest, type Cart, type CartGroup, type Directory, type Line, type Menu, type Order, type Product, type Shop, type Storefront, type User } from "./api";

const cartKey = ["cart"] as const;
const pendingAddsKey = ["cart-pending-adds"] as const;
const syncingLinesKey = ["cart-syncing-lines"] as const;

type AddItem = { shop: Shop; product: Product; options: string[]; note: string };
type PendingChange = { shop: Shop; line: Line; delta: number; key: string; moveToTop?: boolean };
type PreviewGroup = CartGroup & { saving?: boolean };
const activeQueues = new WeakSet<QueryClient>();
const noPendingAdds: PendingChange[] = [];
let nextPendingLine = 0;

function selectionKey(line: Line) {
  return JSON.stringify([line.product_id, [...(line.option_ids ?? line.options.map(option => option.id))].sort(), line.note]);
}

function cartLines(cart: Cart | undefined) {
  return cart?.groups.flatMap(group => group.items) ?? [];
}

function recomputeCart(groups: PreviewGroup[]): Cart & { groups: PreviewGroup[] } {
  const nextGroups: PreviewGroup[] = [];
  let count = 0;
  let subtotal = 0;
  let discount = 0;
  let ready = true;

  for (const group of groups) {
    const items = group.items.filter(item => item.quantity > 0);
    if (!items.length) continue;
    const groupSubtotal = items.reduce((sum, item) => sum + item.total, 0);
    const groupCount = items.reduce((sum, item) => sum + item.quantity, 0);
    const groupDiscount = group.discount > 0 ? Math.min(groupSubtotal, group.discount) : 0;
    const groupTotal = Math.max(0, groupSubtotal - groupDiscount);
    const groupReady = items.every(item => item.available);
    nextGroups.push({
      ...group,
      items,
      count: groupCount,
      subtotal: groupSubtotal,
      discount: groupDiscount,
      total: groupTotal,
      ready: groupReady,
    });
    count += groupCount;
    subtotal += groupSubtotal;
    discount += groupDiscount;
    ready = ready && groupReady;
  }

  return {
    groups: nextGroups,
    count,
    subtotal,
    discount,
    total: Math.max(0, subtotal - discount),
    ready: nextGroups.length > 0 && ready,
  };
}

function cartPreview(cart: Cart | undefined, pending: PendingChange[]): Cart | undefined {
  if (!pending.length) return cart;
  const groups = new Map<string, PreviewGroup>(cart?.groups.map(group => [group.shop.id, group]));
  let order = cart?.groups.map(group => group.shop.id) ?? [];
  for (const { shop, line, delta, key, moveToTop } of pending) {
    if (!delta) continue;
    const group = groups.get(shop.id) ?? { shop, items: [], count: 0, subtotal: 0, discount: 0, total: 0, ready: true };
    const items = [...group.items];
    const index = items.findIndex(item => selectionKey(item) === key);
    const existing = items[index];
    const quantity = Math.max(0, Math.min(20, (existing?.quantity ?? 0) + delta));
    let promote = false;
    if (existing) {
      if (quantity) {
        const updated = { ...existing, quantity, total: existing.unit_price * quantity };
        if (moveToTop && delta > 0) {
          items.splice(index, 1);
          items.unshift(updated);
          promote = true;
        } else {
          items[index] = updated;
        }
      } else {
        items.splice(index, 1);
      }
    } else if (quantity) {
      items.unshift({ ...line, quantity, total: line.unit_price * quantity });
      promote = true;
    }
    groups.set(shop.id, { ...group, items, saving: true });
    if (promote) {
      order = [shop.id, ...order.filter(id => id !== shop.id)];
    } else if (!order.includes(shop.id)) {
      order.push(shop.id);
    }
  }
  return recomputeCart(order.map(id => groups.get(id)!).filter(Boolean));
}

function pendingChanges(client: QueryClient) {
  return client.getQueryData<PendingChange[]>(pendingAddsKey) ?? noPendingAdds;
}

async function flushCart(client: QueryClient) {
  if (activeQueues.has(client)) return;
  activeQueues.add(client);
  client.setQueryData(syncingLinesKey, 1);
  try {
    while (pendingChanges(client).length) {
      const change = pendingChanges(client)[0];
      const sent = change.delta;
      if (!sent) {
        client.setQueryData<PendingChange[]>(pendingAddsKey, pending => pending?.filter(item => item.key !== change.key));
        continue;
      }
      try {
        const existing = cartLines(client.getQueryData<Cart>(cartKey)).find(line => selectionKey(line) === change.key);
        const serverCart = sent > 0 && (change.moveToTop !== false || !existing)
          ? await cartRequest("/cart/items", "POST", { product_id: change.line.product_id, quantity: sent,
              options: change.line.option_ids ?? change.line.options.map(option => option.id), note: change.line.note })
          : existing ? await cartRequest(`/cart/items/${encodeURIComponent(existing.id)}`, "PATCH", { delta: sent })
            : await cartRequest("/cart");
        // Acknowledging an older request must not erase taps made while it was in flight.
        notifyManager.batch(() => {
          client.setQueryData(cartKey, serverCart);
          client.setQueryData<PendingChange[]>(pendingAddsKey, pending => pending?.flatMap(item => {
            if (item.key !== change.key) return [item];
            const delta = item.delta - sent;
            return delta ? [{ ...item, delta }] : [];
          }));
        });
        broadcastCartChange();
      } catch (error) {
        // Never retry a non-idempotent add after a lost response. Read the actual cart,
        // discard this selection's unsaved changes, and leave other selections queued.
        let actual: Cart | undefined;
        try { actual = await cartRequest("/cart"); } catch { /* read again once idle */ }
        notifyManager.batch(() => {
          if (actual) client.setQueryData(cartKey, actual);
          else void client.invalidateQueries({ queryKey: cartKey, refetchType: "none" });
          client.setQueryData<PendingChange[]>(pendingAddsKey, pending => pending?.filter(item => item.key !== change.key));
        });
        toast.error(error instanceof Error ? error.message : "Could not update your cart. Try again.");
      }
    }
  } finally {
    activeQueues.delete(client);
    client.setQueryData(syncingLinesKey, 0);
  }
}

function changeCart(client: QueryClient, shop: Shop, line: Line, delta: 1 | -1, moveToTop = false) {
  const key = selectionKey(line);
  const pending = pendingChanges(client);
  const current = cartPreview(client.getQueryData<Cart>(cartKey), pending);
  const quantity = cartLines(current).find(item => selectionKey(item) === key)?.quantity ?? 0;
  if (delta > 0 && (quantity >= 20 || !line.available)) return;
  if (delta < 0 && quantity === 0) return;
  void client.cancelQueries({ queryKey: cartKey });
  const previous = pending.find(item => item.key === key);
  client.setQueryData<PendingChange[]>(pendingAddsKey, previous
    ? pending.map(item => item.key === key ? { ...item, delta: item.delta + delta, moveToTop: moveToTop || item.moveToTop } : item)
    : [...pending, { shop, line, delta, key, moveToTop }]);
  void flushCart(client);
}

export function useStorefront() {
  return useQuery({
    queryKey: ["storefront"],
    queryFn: ({ signal }) => api<Storefront>("/storefront", "GET", undefined, signal),
    staleTime: 60_000,
    gcTime: 15 * 60_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

export async function fetchDirectory(client: QueryClient, signal?: AbortSignal): Promise<Directory> {
  const result = await api<Directory>("/shops", "GET", undefined, signal);
  signal?.throwIfAborted();
  for (const [shopId, menu] of Object.entries(result.menus)) {
    client.setQueryData(["shop", shopId], menu);
  }
  return result;
}

export function useDirectory(enabled = true) {
  const client = useQueryClient();
  return useQuery({
    queryKey: ["directory"],
    enabled,
    queryFn: ({ signal }) => fetchDirectory(client, signal),
    staleTime: 60_000,
    gcTime: 15 * 60_000,
  });
}

export function useShopMenu(id: string) {
  return useQuery({
    queryKey: ["shop", id],
    queryFn: ({ signal }) => api<Menu>(`/shops/${encodeURIComponent(id)}`, "GET", undefined, signal),
    staleTime: 60_000,
    gcTime: 15 * 60_000,
  });
}

export function useCart() {
  const client = useCartClient();
  const { data: pending = noPendingAdds } = useQuery({
    queryKey: pendingAddsKey,
    queryFn: () => noPendingAdds,
    enabled: false,
  }, client);
  const { data: syncingCount = 0 } = useQuery({
    queryKey: syncingLinesKey,
    queryFn: () => 0,
    enabled: false,
  }, client);
  const isAdding = pending.some(change => change.delta > 0);
  const isSyncing = syncingCount > 0 || pending.length > 0;
  const cart = useQuery({
    queryKey: cartKey,
    queryFn: () => cartRequest("/cart"),
    // The mutation response supplies the new cart. A read during a write could return stale quantities.
    enabled: !isAdding && !isSyncing,
    staleTime: 25_000,
    gcTime: 15 * 60_000,
  }, client);
  const preview = useMemo(() => cartPreview(cart.data, pending), [cart.data, pending]);
  return { ...cart, preview, isAdding, isSyncing };
}

const privateQueryKeys = new Set(["orders", "order", "dashboard", "themes", "analytics", "admin-cravings", "order-notifications", "super-security"]);

export function customerOrderScope(user?: User | null) {
  return user?.role === "customer" && !user.password_change_required ? user.id ?? user.email ?? null : null;
}

export const orderHistoryKey = (user?: User | null) => ["orders", customerOrderScope(user)] as const;
export const orderDetailKey = (user: User | null | undefined, id: string) => ["order", customerOrderScope(user), id] as const;

function sessionScope(user?: User | null) {
  return user ? JSON.stringify([user.role, user.id ?? user.email, user.shop_id]) : null;
}

export const sessionChannelName = "socials-session-changed";
export const sessionTabToken = Math.random().toString(36).slice(2);

export function clearPrivateQueries(client: QueryClient) {
  client.removeQueries({ predicate: query => privateQueryKeys.has(String(query.queryKey[0])) });
}

// Authentication changes must never carry another account's private cache forward.
export async function setSessionUser(client: QueryClient, user: User | null) {
  await client.cancelQueries({ queryKey: ["user"] });
  clearPrivateQueries(client);
  client.setQueryData(["user"], user);
  // The cookie is shared by tabs, so other tabs must also forget old private data.
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const channel = new BroadcastChannel(sessionChannelName);
      channel.postMessage(sessionTabToken);
      channel.close();
    } catch { /* The server still authorizes every individual request. */ }
  }
}

export function useOrderHistory(user: User | null | undefined, interval: number | false = false, warmOnly = false) {
  const client = useQueryClient();
  return useQuery({
    queryKey: orderHistoryKey(user),
    queryFn: async ({ signal }) => {
      try {
        return await api<Order[]>("/orders", "GET", undefined, signal);
      } catch (error) {
        if (error instanceof ApiError && [401, 403].includes(error.status)) {
          void client.invalidateQueries({ queryKey: ["user"] });
        }
        throw error;
      }
    },
    enabled: customerOrderScope(user) !== null,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchInterval: interval,
    notifyOnChangeProps: warmOnly ? [] : undefined,
  });
}

export function useUser() {
  const client = useQueryClient();
  return useQuery({
    queryKey: ["user"],
    queryFn: async ({ signal }) => {
      const bootstrapOrders = typeof window !== "undefined" && window.location.pathname === "/orders";
      try {
        const { orders, ...profile } = await api<User & { orders?: Order[] }>(
          bootstrapOrders ? "/auth/me?include_orders=true" : "/auth/me", "GET", undefined, signal,
        );
        signal.throwIfAborted();
        const previous = client.getQueryData<User | null>(["user"]);
        if (previous !== undefined && sessionScope(previous) !== sessionScope(profile)) clearPrivateQueries(client);
        if (orders && customerOrderScope(profile)) client.setQueryData(orderHistoryKey(profile), orders);
        return profile;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          clearPrivateQueries(client);
          return null;
        }
        throw error;
      }
    },
    staleTime: 30_000,
    gcTime: 15 * 60_000,
  });
}

export function useAddItem() {
  const client = useCartClient();
  const mutate = useCallback(({ shop, product, options, note }: AddItem) => {
    const selected = product.options.filter(option => options.includes(option.id));
    const price = product.price + selected.reduce((sum, option) => sum + option.price, 0);
    const line: Line = {
      id: `pending-${++nextPendingLine}`, product_id: product.id, name: product.name,
      quantity: 1, note: note.trim(), options: selected, option_ids: selected.map(option => option.id),
      unit_price: price, total: price, available: shop.accepting && product.available, photo_url: product.photo_url,
    };
    changeCart(client, shop, line, 1, true);
  }, [client]);
  return { mutate };
}

export function useUpdateCartQuantity() {
  const client = useCartClient();
  const mutate = useCallback((shop: Shop, line: Line, delta: 1 | -1) => {
    changeCart(client, shop, line, delta);
  }, [client]);
  return { mutate };
}
