-- =========================================================
-- CORREÇÃO 1B — parte 1: banco de dados
-- =========================================================

-- 1) Rate limit persistente para o fluxo público
CREATE TABLE IF NOT EXISTS public.public_request_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket text NOT NULL,
  key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_public_request_log_lookup
  ON public.public_request_log (bucket, key, created_at DESC);
ALTER TABLE public.public_request_log ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.public_request_log TO service_role;

-- 2) Idempotência em bill_payments
ALTER TABLE public.bill_payments
  ADD COLUMN IF NOT EXISTS idempotency_key text;
CREATE UNIQUE INDEX IF NOT EXISTS uq_bill_payments_idempotency
  ON public.bill_payments (idempotency_key) WHERE idempotency_key IS NOT NULL;

-- 3) Estados e unicidade no ledger do Stripe
ALTER TABLE public.stripe_webhook_events
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'received';
CREATE UNIQUE INDEX IF NOT EXISTS uq_stripe_events_event_id
  ON public.stripe_webhook_events (event_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_stripe_events_session
  ON public.stripe_webhook_events (session_id) WHERE session_id IS NOT NULL;

-- 4) Índice de token público das mesas
CREATE UNIQUE INDEX IF NOT EXISTS uq_tables_public_token
  ON public.tables (public_token);

-- =========================================================
-- 5) REMOÇÃO TOTAL DO ACESSO ANÔNIMO DIRETO
-- =========================================================
DROP POLICY IF EXISTS "Anon can read basic table info for QR ordering" ON public.tables;
DROP POLICY IF EXISTS "Anon can occupy free tables only" ON public.tables;
REVOKE ALL ON public.tables FROM anon;

DROP POLICY IF EXISTS "Public can create orders" ON public.orders;
DROP POLICY IF EXISTS "Users can insert orders" ON public.orders;
DROP POLICY IF EXISTS "Users can update orders" ON public.orders;
DROP POLICY IF EXISTS "Users can view orders" ON public.orders;
DROP POLICY IF EXISTS "Users can only access orders from their units" ON public.orders;
REVOKE ALL ON public.orders FROM anon;
CREATE POLICY "orders_staff_insert" ON public.orders FOR INSERT TO authenticated
  WITH CHECK (public.has_unit_access(auth.uid(), unit_id));
CREATE POLICY "orders_staff_update" ON public.orders FOR UPDATE TO authenticated
  USING (public.has_unit_access(auth.uid(), unit_id))
  WITH CHECK (public.has_unit_access(auth.uid(), unit_id));

DROP POLICY IF EXISTS "Public can create order_items for table orders" ON public.order_items;
DROP POLICY IF EXISTS "Users can insert order items" ON public.order_items;
DROP POLICY IF EXISTS "Users can update order items" ON public.order_items;
DROP POLICY IF EXISTS "Users can view order items" ON public.order_items;
DROP POLICY IF EXISTS "Users can only access order items from their units" ON public.order_items;
REVOKE ALL ON public.order_items FROM anon;
CREATE POLICY "order_items_staff_select" ON public.order_items FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_items.order_id
                 AND public.has_unit_access(auth.uid(), o.unit_id)));
CREATE POLICY "order_items_staff_insert" ON public.order_items FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_items.order_id
                 AND public.has_unit_access(auth.uid(), o.unit_id)));
CREATE POLICY "order_items_staff_update" ON public.order_items FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_items.order_id
                 AND public.has_unit_access(auth.uid(), o.unit_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_items.order_id
                 AND public.has_unit_access(auth.uid(), o.unit_id)));

DROP POLICY IF EXISTS "Users can only access bill payments from their units" ON public.bill_payments;
DROP POLICY IF EXISTS "Unit staff can view all payments" ON public.bill_payments;
DROP POLICY IF EXISTS "Unit staff can update bill payments" ON public.bill_payments;
REVOKE ALL ON public.bill_payments FROM anon;
CREATE POLICY "bill_payments_staff_select" ON public.bill_payments FOR SELECT TO authenticated
  USING (public.has_unit_access(auth.uid(), unit_id));

DROP POLICY IF EXISTS "Anon can insert pix transactions with valid order" ON public.pix_transactions;
DROP POLICY IF EXISTS "Users can only access PIX transactions from their units" ON public.pix_transactions;
DROP POLICY IF EXISTS "Staff can insert pix transactions" ON public.pix_transactions;
DROP POLICY IF EXISTS "Staff can read pix transactions" ON public.pix_transactions;
DROP POLICY IF EXISTS "Staff can update pix transactions" ON public.pix_transactions;
REVOKE ALL ON public.pix_transactions FROM anon;
CREATE POLICY "pix_staff_select" ON public.pix_transactions FOR SELECT TO authenticated
  USING (public.has_unit_access(auth.uid(), unit_id));
CREATE POLICY "pix_staff_insert" ON public.pix_transactions FOR INSERT TO authenticated
  WITH CHECK (public.has_unit_access(auth.uid(), unit_id));
CREATE POLICY "pix_staff_update" ON public.pix_transactions FOR UPDATE TO authenticated
  USING (public.has_unit_access(auth.uid(), unit_id))
  WITH CHECK (public.has_unit_access(auth.uid(), unit_id));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.orders TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_items TO authenticated;
GRANT SELECT ON public.bill_payments TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.pix_transactions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tables TO authenticated;
GRANT ALL ON public.orders, public.order_items, public.bill_payments,
  public.pix_transactions, public.tables TO service_role;

-- =========================================================
-- 6) Rate limit helper (service role only)
-- =========================================================
CREATE OR REPLACE FUNCTION public.hit_rate_limit(_bucket text, _key text, _limit int, _window_seconds int)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _count int;
BEGIN
  DELETE FROM public.public_request_log
   WHERE created_at < now() - interval '1 day';

  SELECT count(*) INTO _count
    FROM public.public_request_log
   WHERE bucket = _bucket AND key = _key
     AND created_at > now() - make_interval(secs => _window_seconds);

  IF _count >= _limit THEN RETURN false; END IF;

  INSERT INTO public.public_request_log (bucket, key) VALUES (_bucket, _key);
  RETURN true;
END; $$;

-- =========================================================
-- 7) Pedido público por token da mesa (preços sempre do banco)
-- =========================================================
CREATE OR REPLACE FUNCTION public.create_public_table_order(
  _table_token text,
  _items jsonb,
  _customer_name text DEFAULT NULL,
  _customer_phone text DEFAULT NULL,
  _payment_method text DEFAULT NULL,
  _change_for numeric DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _table public.tables;
  _item jsonb;
  _product public.products;
  _variation public.product_variations;
  _qty int;
  _price numeric;
  _line numeric;
  _total numeric := 0;
  _order public.orders;
  _name text;
  _phone text;
  _method text;
  _item_count int;
BEGIN
  IF _table_token IS NULL OR length(_table_token) < 16 THEN
    RAISE EXCEPTION 'INVALID_TABLE_TOKEN';
  END IF;

  SELECT * INTO _table FROM public.tables WHERE public_token = _table_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_TABLE_TOKEN'; END IF;

  IF NOT public.hit_rate_limit('public_order', _table.id::text, 12, 600) THEN
    RAISE EXCEPTION 'RATE_LIMITED';
  END IF;

  IF _items IS NULL OR jsonb_typeof(_items) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_ITEMS';
  END IF;
  _item_count := jsonb_array_length(_items);
  IF _item_count < 1 OR _item_count > 50 THEN RAISE EXCEPTION 'INVALID_ITEMS'; END IF;

  _name := NULLIF(regexp_replace(coalesce(_customer_name,''), '[<>]', '', 'g'), '');
  _name := left(trim(_name), 100);
  _phone := NULLIF(regexp_replace(coalesce(_customer_phone,''), '\D', '', 'g'), '');
  IF _phone IS NOT NULL AND (length(_phone) < 10 OR length(_phone) > 15) THEN
    RAISE EXCEPTION 'INVALID_PHONE';
  END IF;
  _method := CASE WHEN _payment_method IN ('cash','pix','credit','debit') THEN _payment_method ELSE NULL END;

  INSERT INTO public.orders (unit_id, table_id, channel, status, total_price,
                             customer_name, customer_phone, payment_method, change_for)
  VALUES (_table.unit_id, _table.id, 'table', 'pending', 0,
          _name, _phone, _method,
          CASE WHEN _method = 'cash' THEN _change_for ELSE NULL END)
  RETURNING * INTO _order;

  FOR _item IN SELECT * FROM jsonb_array_elements(_items) LOOP
    _qty := coalesce((_item->>'quantity')::int, 0);
    IF _qty < 1 OR _qty > 99 THEN RAISE EXCEPTION 'INVALID_QUANTITY'; END IF;

    SELECT * INTO _product FROM public.products
      WHERE id = (_item->>'product_id')::uuid
        AND unit_id = _table.unit_id
        AND available = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCT_UNAVAILABLE'; END IF;
    IF _product.is_variable_price THEN RAISE EXCEPTION 'VARIABLE_PRICE_NOT_ALLOWED'; END IF;

    _variation := NULL;
    IF (_item->>'variation_id') IS NOT NULL THEN
      SELECT * INTO _variation FROM public.product_variations
        WHERE id = (_item->>'variation_id')::uuid
          AND product_id = _product.id
          AND available = true;
      IF NOT FOUND THEN RAISE EXCEPTION 'VARIATION_UNAVAILABLE'; END IF;
    END IF;

    _price := coalesce(_variation.price, _product.price);
    IF _price IS NULL OR _price < 0 THEN RAISE EXCEPTION 'INVALID_PRICE'; END IF;
    _line := round(_price * _qty, 2);
    _total := _total + _line;

    INSERT INTO public.order_items (order_id, product_id, product_name, quantity,
                                    unit_price, total_price, notes, variation_name)
    VALUES (_order.id, _product.id,
            CASE WHEN _variation.name IS NOT NULL
                 THEN _product.name || ' (' || _variation.name || ')'
                 ELSE _product.name END,
            _qty, _price, _line,
            left(regexp_replace(coalesce(_item->>'notes',''), '[<>]', '', 'g'), 200),
            _variation.name);
  END LOOP;

  IF _total <= 0 THEN RAISE EXCEPTION 'INVALID_TOTAL'; END IF;

  UPDATE public.orders SET total_price = _total WHERE id = _order.id
    RETURNING * INTO _order;

  UPDATE public.tables SET status = 'occupied'
    WHERE id = _table.id AND status = 'free';

  RETURN jsonb_build_object(
    'order_id', _order.id,
    'order_number', _order.order_number,
    'total_price', _total,
    'tracking_token', _order.tracking_token
  );
END; $$;

-- =========================================================
-- 8) Pagamento de conta transacional (bloqueio + saldo real)
-- =========================================================
CREATE OR REPLACE FUNCTION public.create_bill_payment_secure(
  _table_token text,
  _amount numeric,
  _customer_name text,
  _customer_phone text,
  _payment_method text,
  _split_type text,
  _split_details jsonb,
  _idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _table public.tables;
  _bill_total numeric;
  _registered numeric;
  _remaining numeric;
  _payment public.bill_payments;
  _name text;
  _phone text;
  _method text;
  _split text;
BEGIN
  IF _table_token IS NULL OR length(_table_token) < 16 THEN
    RAISE EXCEPTION 'INVALID_TABLE_TOKEN';
  END IF;
  SELECT * INTO _table FROM public.tables WHERE public_token = _table_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_TABLE_TOKEN'; END IF;

  IF _idempotency_key IS NOT NULL THEN
    SELECT * INTO _payment FROM public.bill_payments
      WHERE idempotency_key = _idempotency_key AND table_id = _table.id;
    IF FOUND THEN
      RETURN jsonb_build_object('payment_id', _payment.id, 'status', _payment.status,
                                'amount', _payment.amount, 'duplicate', true);
    END IF;
  END IF;

  IF NOT public.hit_rate_limit('bill_payment', _table.id::text, 20, 3600) THEN
    RAISE EXCEPTION 'RATE_LIMITED';
  END IF;

  IF _amount IS NULL OR _amount <= 0 OR _amount > 100000 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT';
  END IF;

  _phone := regexp_replace(coalesce(_customer_phone,''), '\D', '', 'g');
  IF length(_phone) < 10 OR length(_phone) > 15 THEN RAISE EXCEPTION 'INVALID_PHONE'; END IF;
  _name := left(trim(regexp_replace(coalesce(_customer_name,'Cliente'), '[<>]', '', 'g')), 100);
  _method := CASE WHEN _payment_method IN ('pix','cash','credit','debit') THEN _payment_method ELSE 'pix' END;
  _split := CASE WHEN _split_type IN ('equal','by_order','custom') THEN _split_type ELSE 'equal' END;

  -- Bloqueia a conta da mesa para evitar corrida entre pagamentos simultâneos
  PERFORM 1 FROM public.tables WHERE id = _table.id FOR UPDATE;

  SELECT coalesce(sum(total_price),0) INTO _bill_total
    FROM public.orders
   WHERE table_id = _table.id
     AND status IN ('pending','preparing','ready','delivered');

  IF _bill_total <= 0 THEN RAISE EXCEPTION 'NO_OPEN_BILL'; END IF;

  SELECT coalesce(sum(amount),0) INTO _registered
    FROM public.bill_payments
   WHERE table_id = _table.id AND status IN ('pending','confirmed');

  _remaining := _bill_total - _registered;
  IF _amount > _remaining + 0.01 THEN RAISE EXCEPTION 'AMOUNT_EXCEEDS_BALANCE'; END IF;

  INSERT INTO public.bill_payments (table_id, unit_id, amount, customer_name, customer_phone,
                                    payment_method, split_type, split_details, status, idempotency_key)
  VALUES (_table.id, _table.unit_id, _amount, _name, _phone, _method, _split,
          coalesce(_split_details, '{}'::jsonb), 'pending', _idempotency_key)
  RETURNING * INTO _payment;

  RETURN jsonb_build_object('payment_id', _payment.id, 'status', _payment.status,
                            'amount', _payment.amount, 'remaining', _remaining - _amount,
                            'duplicate', false);
END; $$;

-- =========================================================
-- 9) Confirmação/rejeição de pagamento por funcionário autenticado
-- =========================================================
CREATE OR REPLACE FUNCTION public.decide_bill_payment(_payment_id uuid, _approve boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _uid uuid := auth.uid();
  _p public.bill_payments;
  _bill_total numeric;
  _confirmed numeric;
  _closed boolean := false;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;

  SELECT * INTO _p FROM public.bill_payments WHERE id = _payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_NOT_FOUND'; END IF;
  IF NOT public.has_unit_access(_uid, _p.unit_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _p.status <> 'pending' THEN RAISE EXCEPTION 'PAYMENT_NOT_PENDING'; END IF;

  PERFORM 1 FROM public.tables WHERE id = _p.table_id FOR UPDATE;

  UPDATE public.bill_payments
     SET status = CASE WHEN _approve THEN 'confirmed' ELSE 'rejected' END,
         confirmed_by = _uid,
         confirmed_at = now()
   WHERE id = _p.id AND status = 'pending';

  IF _approve THEN
    SELECT coalesce(sum(total_price),0) INTO _bill_total
      FROM public.orders
     WHERE table_id = _p.table_id
       AND status IN ('pending','preparing','ready','delivered');

    SELECT coalesce(sum(amount),0) INTO _confirmed
      FROM public.bill_payments
     WHERE table_id = _p.table_id AND status = 'confirmed';

    IF _bill_total > 0 AND _confirmed + 0.01 >= _bill_total THEN
      UPDATE public.orders SET status = 'completed'
       WHERE table_id = _p.table_id
         AND status IN ('pending','preparing','ready','delivered');
      UPDATE public.tables SET status = 'free' WHERE id = _p.table_id;
      _closed := true;
    END IF;
  END IF;

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, metadata)
  VALUES (CASE WHEN _approve THEN 'Pagamento de conta confirmado' ELSE 'Pagamento de conta rejeitado' END,
          'payment', _uid, _p.unit_id, 'info',
          jsonb_build_object('payment_id', _p.id, 'table_id', _p.table_id,
                             'amount', _p.amount, 'bill_closed', _closed));

  RETURN jsonb_build_object('ok', true, 'approved', _approve, 'bill_closed', _closed);
END; $$;

-- =========================================================
-- 10) Funções SECURITY DEFINER endurecidas
-- =========================================================
CREATE OR REPLACE FUNCTION public.delete_order_cascade(_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _uid uuid := auth.uid();
  _unit uuid;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  SELECT unit_id INTO _unit FROM public.orders WHERE id = _order_id;
  IF _unit IS NULL THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;
  IF NOT public.has_unit_access(_uid, _unit) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF NOT (public.has_role(_uid,'admin') OR public.has_role(_uid,'manager') OR public.is_developer(_uid)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  DELETE FROM public.order_items WHERE order_id = _order_id;
  DELETE FROM public.order_payments WHERE order_id = _order_id;
  DELETE FROM public.delivery_orders WHERE order_id = _order_id;
  DELETE FROM public.pix_transactions WHERE order_id = _order_id;
  DELETE FROM public.orders WHERE id = _order_id;

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, metadata)
  VALUES ('Pedido excluído', 'order', _uid, _unit, 'warning', jsonb_build_object('order_id', _order_id));
END; $$;

DROP FUNCTION IF EXISTS public.ai_credit_adjust(text, numeric, text, uuid);
CREATE OR REPLACE FUNCTION public.ai_credit_adjust(_system_slug text, _amount numeric, _reason text DEFAULT 'admin adjust')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _sys public.ai_systems;
  _actor uuid := auth.uid();
  _saldo_antes numeric;
  _saldo_depois numeric;
  _delta numeric;
BEGIN
  IF _actor IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF NOT (public.has_role(_actor,'admin') OR public.is_developer(_actor)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT * INTO _sys FROM public.ai_systems WHERE slug = _system_slug;
  IF NOT FOUND THEN RAISE EXCEPTION 'AI_SYSTEM_NOT_FOUND'; END IF;

  SELECT available_credits INTO _saldo_antes
    FROM public.ai_system_wallets WHERE system_id = _sys.id FOR UPDATE;

  UPDATE public.ai_system_wallets
     SET available_credits = GREATEST(0, available_credits + _amount), updated_at = now()
   WHERE system_id = _sys.id
   RETURNING available_credits INTO _saldo_depois;

  _delta := _saldo_depois - _saldo_antes;

  INSERT INTO public.ai_system_transactions (system_id, user_id, type, amount, metadata)
  VALUES (_sys.id, _actor, 'admin_adjust'::public.ai_transaction_type, _delta,
          jsonb_build_object('reason', _reason, 'requested', _amount, 'applied', _delta));

  INSERT INTO public.admin_logs (action, category, user_id, severity, metadata)
  VALUES ('Ajuste de créditos IA: '||_system_slug||' ('||_delta||')', 'ai', _actor, 'info',
          jsonb_build_object('system', _system_slug, 'requested', _amount, 'applied', _delta, 'reason', _reason));

  RETURN jsonb_build_object('ok', true, 'requested', _amount, 'applied', _delta,
                            'previous', _saldo_antes, 'current', _saldo_depois);
END; $$;

DROP FUNCTION IF EXISTS public.ai_system_set_status(text, ai_system_status, uuid);
CREATE OR REPLACE FUNCTION public.ai_system_set_status(_system_slug text, _status ai_system_status)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _actor uuid := auth.uid();
BEGIN
  IF _actor IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF NOT (public.has_role(_actor,'admin') OR public.is_developer(_actor)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  UPDATE public.ai_systems SET status = _status, updated_at = now() WHERE slug = _system_slug;
  INSERT INTO public.admin_logs (action, category, user_id, severity)
  VALUES ('Sistema IA '||_system_slug||' -> '||_status::text, 'ai', _actor, 'warning');
END; $$;

DROP FUNCTION IF EXISTS public.ai_system_update_limits(text, numeric, numeric, uuid);
CREATE OR REPLACE FUNCTION public.ai_system_update_limits(_system_slug text, _daily numeric DEFAULT NULL, _monthly numeric DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _actor uuid := auth.uid(); _sys_id uuid;
BEGIN
  IF _actor IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF NOT (public.has_role(_actor,'admin') OR public.is_developer(_actor)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  SELECT id INTO _sys_id FROM public.ai_systems WHERE slug=_system_slug;
  IF _sys_id IS NULL THEN RAISE EXCEPTION 'AI_SYSTEM_NOT_FOUND'; END IF;
  UPDATE public.ai_system_wallets
     SET daily_limit = _daily, monthly_limit = _monthly, updated_at = now()
   WHERE system_id = _sys_id;
END; $$;

-- =========================================================
-- 11) Permissões de execução
-- =========================================================
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM anon, PUBLIC;

REVOKE EXECUTE ON FUNCTION public.hit_rate_limit(text, text, int, int) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.create_public_table_order(text, jsonb, text, text, text, numeric) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.create_bill_payment_secure(text, numeric, text, text, text, text, jsonb, text) FROM authenticated;

GRANT EXECUTE ON FUNCTION public.hit_rate_limit(text, text, int, int) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_public_table_order(text, jsonb, text, text, text, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_bill_payment_secure(text, numeric, text, text, text, text, jsonb, text) TO service_role;

GRANT EXECUTE ON FUNCTION public.decide_bill_payment(uuid, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_order_cascade(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ai_credit_adjust(text, numeric, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ai_system_set_status(text, ai_system_status) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ai_system_update_limits(text, numeric, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rotate_table_public_token(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_unit_access(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, app_role) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_developer(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_user_units(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_default_unit(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_unit_with_owner(text, text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reset_unit_data(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reset_order_counter(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.add_inventory_movement(uuid, inventory_movement_type, numeric, text, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ai_debit_credits(text, numeric, text, integer, integer, numeric, integer, uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.is_valid_order_access(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_pending_pix_transactions() TO service_role;
GRANT EXECUTE ON FUNCTION public.add_marketing_credits(uuid, uuid, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_marketing_credit(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_admin_log(text, text, text, jsonb, uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_notification(text, text, text, text, uuid, uuid, text, jsonb) TO service_role;