import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, ApiError, cartRequest, type Directory, type Menu, type Storefront, type User } from "./api";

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
  return useQuery({
    queryKey: ["cart"],
    queryFn: () => cartRequest("/cart"),
    staleTime: 25_000,
    gcTime: 15 * 60_000,
  });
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
  const client = useQueryClient();
  return useMutation({
    scope: { id: "cart" },
    mutationFn: (body: { product_id: string; quantity?: number; options?: string[]; note?: string }) =>
      cartRequest("/cart/items", "POST", body),
    onSuccess: (cart) => client.setQueryData(["cart"], cart),
  });
}
