import type { createClient } from "@/lib/supabase/client";
import type { CartItem } from "@/lib/store/useCartStore";

type SupabaseClient = ReturnType<typeof createClient>;

const cartSyncQueues = new Map<string, Promise<void>>();

export const syncCartItems = async (supabase: SupabaseClient, cartId: string, items: CartItem[]) => {
  if (items.length > 0) {
    const { error: upsertError } = await supabase.from("cart_items").upsert(
      items.map(({ id, quantity }) => ({ cart_id: cartId, product_id: id, quantity })),
      { onConflict: "cart_id,product_id" },
    );
    if (upsertError) throw upsertError;

    const productIds = items.map(({ id }) => id);
    const { error: deleteError } = await supabase
      .from("cart_items")
      .delete()
      .eq("cart_id", cartId)
      .not("product_id", "in", `(${productIds.join(",")})`);
    if (deleteError) throw deleteError;
    return;
  }

  const { error } = await supabase.from("cart_items").delete().eq("cart_id", cartId);
  if (error) throw error;
};

export const enqueueCartSync = (cartId: string, sync: () => Promise<void>) => {
  const previous = cartSyncQueues.get(cartId) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(sync);
  cartSyncQueues.set(cartId, current);

  const clearQueue = () => {
    if (cartSyncQueues.get(cartId) === current) cartSyncQueues.delete(cartId);
  };
  void current.then(clearQueue, clearQueue);

  return current;
};
