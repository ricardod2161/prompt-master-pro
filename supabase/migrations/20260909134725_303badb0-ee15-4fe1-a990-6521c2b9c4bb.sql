-- 1) Policy-only helper must not be callable from the API
REVOKE EXECUTE ON FUNCTION public.is_valid_order_access(uuid) FROM anon, authenticated, PUBLIC;

-- 2) Inventory movements: never trust a client-supplied user id
CREATE OR REPLACE FUNCTION public.add_inventory_movement(
  _item_id uuid,
  _type inventory_movement_type,
  _quantity numeric,
  _notes text DEFAULT NULL::text,
  _created_by uuid DEFAULT NULL::uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _previous_stock numeric;
  _new_stock numeric;
  _is_subtraction boolean;
  _unit uuid;
  _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED';
  END IF;

  IF _quantity IS NULL OR _quantity <= 0 OR _quantity > 1000000 THEN
    RAISE EXCEPTION 'INVALID_QUANTITY';
  END IF;

  SELECT current_stock, unit_id INTO _previous_stock, _unit
  FROM public.inventory_items
  WHERE id = _item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item de inventário não encontrado';
  END IF;

  IF NOT public.has_unit_access(_uid, _unit) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  _is_subtraction := _type IN ('sale', 'waste', 'transfer');

  IF _is_subtraction THEN
    _new_stock := _previous_stock - _quantity;
  ELSE
    _new_stock := _previous_stock + _quantity;
  END IF;

  INSERT INTO public.inventory_movements (
    inventory_item_id, type, quantity, previous_stock, new_stock, notes, created_by
  ) VALUES (
    _item_id, _type, _quantity, _previous_stock, _new_stock, left(coalesce(_notes,''), 500), _uid
  );

  UPDATE public.inventory_items
  SET current_stock = _new_stock
  WHERE id = _item_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.add_inventory_movement(uuid, inventory_movement_type, numeric, text, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.add_inventory_movement(uuid, inventory_movement_type, numeric, text, uuid) TO authenticated, service_role;

-- 3) Internal rate-limit log: explicit deny-all policy (service role bypasses RLS)
DROP POLICY IF EXISTS "No API access to request log" ON public.public_request_log;
CREATE POLICY "No API access to request log"
  ON public.public_request_log
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);