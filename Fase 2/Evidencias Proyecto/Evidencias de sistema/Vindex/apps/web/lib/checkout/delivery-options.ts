export const DELIVERY_METHODS = {
  standard: {
    label: "Envío Estándar",
    description: "Starken / Chilexpress / Bluexpress",
  },
  pickup: {
    label: "Entrega a coordinar",
    description: "Coordina la entrega por el chat de la orden",
  },
} as const;

export type DeliveryMethod = keyof typeof DELIVERY_METHODS;

export type ProductDeliveryOptions = {
  seller_id: string;
  shipping_available?: boolean | null;
  pickup_available?: boolean | null;
};

export const getAvailableDeliveryMethods = (
  products: readonly ProductDeliveryOptions[],
): DeliveryMethod[] => {
  if (products.length === 0) return [];

  const methods: DeliveryMethod[] = [];
  if (products.every((product) => product.shipping_available !== false)) {
    methods.push("standard");
  }
  if (
    products.every((product) => product.pickup_available !== false) &&
    new Set(products.map((product) => product.seller_id)).size === 1
  ) {
    methods.push("pickup");
  }

  return methods;
};
