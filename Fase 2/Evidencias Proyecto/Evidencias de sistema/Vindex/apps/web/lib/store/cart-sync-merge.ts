export type CartQuantityItem = {
  id: number;
  quantity: number;
};

export type RemoteCartQuantityItem = {
  product_id: number;
  quantity: number;
};

export const mergeCartQuantities = (
  localItems: CartQuantityItem[],
  remoteItems: RemoteCartQuantityItem[],
  isSameOwner: boolean,
) => {
  const quantities = new Map(localItems.map(({ id, quantity }) => [id, quantity]));

  if (isSameOwner) return quantities;

  for (const item of remoteItems) {
    quantities.set(item.product_id, (quantities.get(item.product_id) ?? 0) + item.quantity);
  }

  return quantities;
};
