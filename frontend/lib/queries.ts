"use client";

import { notifyManager, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { useCartClient } from "@/components/cart-provider";
import { toast } from "@/components/liquid-glass/glass-toast";
import { api, ApiError, cartRequest, type Cart, type CartGroup, type Directory, type Line, type Menu, type Product, type Shop, type Storefront, type User } from "./api";

const cartKey = ["cart"] as const;
const pendingAddsKey = ["cart-pending-adds"] as const;
const syncingLinesKey = ["cart-syncing-lines"] as const;

type AddItem = { shop: Shop; product: Product; options: string[]; note: string };
type PendingAdd = { shop: Shop; line: Line };
type PreviewGroup = CartGroup & { saving?: boolean };
type CartSyncState = {
  desired: Map<string, number>;
  inFlight: Set<string>;
};
const syncStates = new WeakMap<QueryClient, CartSyncState>();
const noPendingAdds: PendingAdd[] = [];
let nextPendingLine = 0;

function getSyncState(client: QueryClient): CartSyncState {
  let state = syncStates.get(client);
  if (!state) {
    state = { desired: new Map(), inFlight: new Set() };
    syncStates.set(client, state);
  }
  return state;
}

function sameOptions(a: Line["options"], b: Line["options"]) {
  return a.length === b.length && a.every(option => b.some(selected => selected.id === option.id));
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

function applyQuantityChange(cart: Cart | undefined, lineId: string, quantity: number): Cart | undefined {
  if (!cart) return cart;
  const groups = cart.groups.map(group => {
    let touched = false;
    const items = group.items.flatMap(item => {
      if (item.id !== lineId) return [item];
      touched = true;
      if (quantity <= 0) return [];
      return [{ ...item, quantity, total: item.unit_price * quantity }];
    });
    return touched ? { ...group, items } : group;
  });
  return recomputeCart(groups);
}

function mergeServerCart(serverCart: Cart, sync: CartSyncState): Cart {
  let merged: Cart | undefined = serverCart;
  for (const [lineId, quantity] of sync.desired.entries()) {
    merged = applyQuantityChange(merged, lineId, quantity);
  }
  return merged ?? serverCart;
}

function cartPreview(cart: Cart | undefined, pending: PendingAdd[]): { groups: PreviewGroup[]; count: number } | undefined {
  if (!pending.length) return cart;

  const groups = new Map<string, PreviewGroup>(cart?.groups.map(group => [group.shop.id, group]));
  for (const { shop, line } of pending) {
    const group = groups.get(shop.id) ?? { shop, items: [], count: 0, subtotal: 0, discount: 0, total: 0, ready: true };
    const items = [...group.items];
    const index = items.findIndex(item => item.product_id === line.product_id && item.note === line.note
      && sameOptions(item.options, line.options));
    const existing = items[index];
    if (existing) {
      const quantity = existing.quantity + 1;
      items[index] = { ...existing, quantity, total: existing.unit_price * quantity };
    } else {
      items.push(line);
    }
    const subtotal = group.subtotal + line.total;
    const discount = group.discount > 0 ? Math.min(subtotal, group.discount) : 0;
    groups.set(shop.id, {
      ...group,
      items,
      count: group.count + 1,
      subtotal,
      discount,
      total: Math.max(0, subtotal - discount),
      saving: true,
    });
  }
  return recomputeCart([...groups.values()]);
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

export function useDirectory() {
  const client = useQueryClient();
  return useQuery({
    queryKey: ["directory"],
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
  const isAdding = pending.length > 0;
  const isSyncing = syncingCount > 0;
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

export function useUser() {
  return useQuery({
    queryKey: ["user"],
    queryFn: async () => {
      try {
        return await api<User>("/auth/me");
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: 30_000,
    gcTime: 15 * 60_000,
  });
}

export function useAddItem() {
  const client = useCartClient();
  const router = useRouter();
  const removePending = (id: string) => {
    client.setQueryData<PendingAdd[]>(pendingAddsKey, pending => pending?.filter(add => add.line.id !== id));
  };
  return useMutation({
    scope: { id: "cart" },
    networkMode: "always",
    mutationFn: ({ product, options, note }: AddItem) =>
      cartRequest("/cart/items", "POST", { product_id: product.id, options, note }),
    onMutate: ({ shop, product, options, note }) => {
      void client.cancelQueries({ queryKey: cartKey });
      const selected = product.options.filter(option => options.includes(option.id));
      const price = product.price + selected.reduce((sum, option) => sum + option.price, 0);
      const id = `pending-${++nextPendingLine}`;
      const line: Line = {
        id, product_id: product.id, name: product.name, quantity: 1, note: note.trim(), options: selected,
        unit_price: price, total: price, available: true, photo_url: product.photo_url,
      };
      const cartData = client.getQueryData<Cart>(cartKey);
      const existingQty = (cartData?.groups ?? [])
        .filter(group => group.shop.id === shop.id)
        .flatMap(group => group.items)
        .filter(item => item.product_id === product.id)
        .reduce((sum, item) => sum + item.quantity, 0);
      const pendingQty = (client.getQueryData<PendingAdd[]>(pendingAddsKey) ?? [])
        .filter(add => add.shop.id === shop.id && add.line.product_id === product.id)
        .length;
      const totalForDish = existingQty + pendingQty + 1;
      client.setQueryData<PendingAdd[]>(pendingAddsKey, pending => [...(pending ?? []), { shop, line }]);
      toast.success(
        totalForDish > 1 ? `${product.name} added to cart (${totalForDish}×)` : `${product.name} added to cart`,
        {
          id: "cart-added",
          description: `${shop.name} · Stand ${shop.stall}`,
          duration: 2400,
          action: {
            label: "View cart",
            onAction: () => router.push(`/cart?shop=${encodeURIComponent(shop.id)}`),
          },
        },
      );
      return id;
    },
    onSuccess: (cart, _, id) => {
      const sync = getSyncState(client);
      notifyManager.batch(() => {
        client.setQueryData(cartKey, mergeServerCart(cart, sync));
        removePending(id);
      });
    },
    onError: (error, _, id) => {
      notifyManager.batch(() => {
        // A dropped response can hide a successful write. Re-read after the pending adds drain.
        void client.invalidateQueries({ queryKey: cartKey, refetchType: "none" });
        if (id) removePending(id);
      });
      toast.dismiss("cart-added");
      toast.error(error.message);
    },
  }, client);
}

export function useUpdateCartQuantity() {
  const client = useCartClient();
  const [error, setError] = useState<string | null>(null);

  const flushLine = useCallback(async (lineId: string) => {
    const sync = getSyncState(client);
    if (sync.inFlight.has(lineId)) return;
    sync.inFlight.add(lineId);
    client.setQueryData<number>(syncingLinesKey, sync.inFlight.size);
    try {
      while (sync.desired.has(lineId)) {
        const targetQuantity = sync.desired.get(lineId)!;
        const serverCart = await cartRequest(`/cart/items/${encodeURIComponent(lineId)}`, "PATCH", {
          quantity: targetQuantity,
        });
        if (sync.desired.get(lineId) !== targetQuantity) {
          continue;
        }
        sync.desired.delete(lineId);
        client.setQueryData(cartKey, mergeServerCart(serverCart, sync));
        break;
      }
    } catch (err) {
      sync.desired.delete(lineId);
      void client.invalidateQueries({ queryKey: cartKey });
      const message = err instanceof Error ? err.message : "Could not update quantity.";
      setError(message);
      toast.error(message);
    } finally {
      sync.inFlight.delete(lineId);
      client.setQueryData<number>(syncingLinesKey, sync.inFlight.size);
    }
  }, [client]);

  const mutate = useCallback((id: string, rawQuantity: number) => {
    if (id.startsWith("pending-")) return;
    const quantity = Math.max(0, Math.min(20, rawQuantity));
    const sync = getSyncState(client);
    sync.desired.set(id, quantity);
    setError(null);
    client.setQueryData<Cart>(cartKey, current => applyQuantityChange(current, id, quantity));
    void flushLine(id);
  }, [client, flushLine]);

  return { mutate, error };
}
