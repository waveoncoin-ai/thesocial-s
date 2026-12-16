import { notifyManager, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useCartClient } from "@/components/cart-provider";
import { toast } from "@/components/liquid-glass/glass-toast";
import { api, ApiError, cartRequest, type Cart, type CartGroup, type Directory, type Line, type Menu, type Product, type Shop, type Storefront, type User } from "./api";

const cartKey = ["cart"] as const;
const pendingAddsKey = ["cart-pending-adds"] as const;

type AddItem = { shop: Shop; product: Product; options: string[]; note: string };
type PendingAdd = { shop: Shop; line: Line };
type PreviewGroup = CartGroup & { saving?: boolean };
const noPendingAdds: PendingAdd[] = [];
let nextPendingLine = 0;

function cartPreview(cart: Cart | undefined, pending: PendingAdd[]): { groups: PreviewGroup[]; count: number } | undefined {
  if (!pending.length) return cart;

  const groups = new Map<string, PreviewGroup>(cart?.groups.map(group => [group.shop.id, group]));
  for (const { shop, line } of pending) {
    const group = groups.get(shop.id) ?? { shop, items: [], count: 0, subtotal: 0, discount: 0, total: 0, ready: false };
    const items = [...group.items];
    const index = items.findIndex(item => item.product_id === line.product_id && item.note === line.note
      && item.options.length === line.options.length
      && item.options.every(option => line.options.some(selected => selected.id === option.id)));
    const existing = items[index];
    if (existing) {
      const quantity = existing.quantity + 1;
      items[index] = { ...existing, quantity, total: existing.unit_price * quantity };
    } else {
      items.push(line);
    }
    groups.set(shop.id, { ...group, items, count: group.count + 1, saving: true });
  }
  return { groups: [...groups.values()], count: (cart?.count ?? 0) + pending.length };
}

export function useStorefront() {
  return useQuery({
    queryKey: ["storefront"],
    queryFn: () => api<Storefront>("/storefront"),
    staleTime: 60_000,
    gcTime: 15 * 60_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

export async function fetchDirectory(client: QueryClient): Promise<Directory> {
  const result = await api<Directory>("/shops");
  for (const [shopId, menu] of Object.entries(result.menus)) {
    client.setQueryData(["shop", shopId], menu);
  }
  return result;
}

export function useDirectory() {
  const client = useQueryClient();
  return useQuery({
    queryKey: ["directory"],
    queryFn: () => fetchDirectory(client),
    staleTime: 60_000,
    gcTime: 15 * 60_000,
  });
}

export function useShopMenu(id: string) {
  return useQuery({
    queryKey: ["shop", id],
    queryFn: () => api<Menu>(`/shops/${encodeURIComponent(id)}`),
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
  const isAdding = pending.length > 0;
  const cart = useQuery({
    queryKey: cartKey,
    queryFn: () => cartRequest("/cart"),
    // The add response supplies the new cart. A read during the write could already include the pending dish.
    enabled: !isAdding,
    staleTime: 25_000,
    gcTime: 15 * 60_000,
  }, client);
  const preview = useMemo(() => cartPreview(cart.data, pending), [cart.data, pending]);
  return { ...cart, preview, isAdding };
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
      client.setQueryData<PendingAdd[]>(pendingAddsKey, pending => [...(pending ?? []), { shop, line }]);
      return id;
    },
    onSuccess: (cart, _, id) => {
      notifyManager.batch(() => {
        client.setQueryData(cartKey, cart);
        removePending(id);
      });
    },
    onError: (error, _, id) => {
      notifyManager.batch(() => {
        // A dropped response can hide a successful write. Re-read after the pending adds drain.
        void client.invalidateQueries({ queryKey: cartKey, refetchType: "none" });
        if (id) removePending(id);
      });
      toast.error(error.message);
    },
  }, client);
}
