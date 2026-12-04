import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { errorMessage } from "@/api/client";
import { cartApi } from "@/api/endpoints";
import type { Cart } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";

export const CART_KEY = ["cart"] as const;

/** The signed-in user's cart. Disabled (no request) for anonymous visitors. */
export function useCart() {
  const { status, hasPermission } = useAuth();
  return useQuery({
    queryKey: CART_KEY,
    queryFn: cartApi.get,
    enabled: status === "authenticated" && hasPermission("cart:manage"),
  });
}

export function useCartMutations() {
  const queryClient = useQueryClient();
  const onSuccess = (cart: Cart) => queryClient.setQueryData(CART_KEY, cart);
  const onError = (error: unknown) => toast.error(errorMessage(error), { id: "cart-error" });

  const add = useMutation({
    mutationFn: ({ productId, quantity }: { productId: number; quantity: number; name?: string }) =>
      cartApi.add(productId, quantity),
    onSuccess: (cart, variables) => {
      onSuccess(cart);
      toast.success(variables.name ? `Added “${variables.name}” to your cart.` : "Added to your cart.", {
        id: "cart-added",
      });
    },
    onError,
  });
  const update = useMutation({
    mutationFn: ({ itemId, quantity }: { itemId: number; quantity: number }) => cartApi.update(itemId, quantity),
    onSuccess,
    onError,
  });
  const remove = useMutation({ mutationFn: cartApi.remove, onSuccess, onError });
  const clear = useMutation({ mutationFn: cartApi.clear, onSuccess, onError });

  return { add, update, remove, clear };
}
