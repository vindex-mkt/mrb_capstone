ALTER TABLE public.products
  ADD COLUMN pickup_available boolean NOT NULL DEFAULT true;

UPDATE public.products
SET shipping_available = true
WHERE shipping_available IS NULL;

ALTER TABLE public.products
  ALTER COLUMN shipping_available SET DEFAULT true,
  ALTER COLUMN shipping_available SET NOT NULL,
  ADD CONSTRAINT products_delivery_option_required
    CHECK (shipping_available OR pickup_available);

CREATE OR REPLACE FUNCTION public.enforce_order_item_delivery_method()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_shipping_address text;
  v_shipping_available boolean;
  v_pickup_available boolean;
BEGIN
  IF NEW.product_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT o.shipping_address, p.shipping_available, p.pickup_available
  INTO v_shipping_address, v_shipping_available, v_pickup_available
  FROM public.orders o
  JOIN public.products p ON p.id = NEW.product_id
  WHERE o.id = NEW.order_id
  FOR KEY SHARE OF o, p;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF (
    lower(v_shipping_address) LIKE '%coordinar con el vendedor%'
    OR lower(v_shipping_address) LIKE '%acordar con el vendedor%'
    OR lower(v_shipping_address) LIKE 'retiro en tienda%'
  ) THEN
    IF NOT v_pickup_available THEN
      RAISE EXCEPTION 'DELIVERY_METHOD_UNAVAILABLE' USING ERRCODE = 'P0001';
    END IF;
  ELSIF NOT v_shipping_available THEN
    RAISE EXCEPTION 'DELIVERY_METHOD_UNAVAILABLE' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE TRIGGER order_items_validate_delivery_method
BEFORE INSERT OR UPDATE OF order_id, product_id
ON public.order_items
FOR EACH ROW
EXECUTE FUNCTION public.enforce_order_item_delivery_method();
