-- ============ CORREÇÃO 1E — isolamento das contas por ocupação ============

-- 0. BACKUP PRIVADO (idempotente)
CREATE SCHEMA IF NOT EXISTS backup_1e;
REVOKE ALL ON SCHEMA backup_1e FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('backup_1e.orders') IS NULL THEN
    CREATE TABLE backup_1e.orders AS SELECT * FROM public.orders;
  END IF;
  IF to_regclass('backup_1e.bill_payments') IS NULL THEN
    CREATE TABLE backup_1e.bill_payments AS SELECT * FROM public.bill_payments;
  END IF;
  IF to_regclass('backup_1e.notification_outbox') IS NULL THEN
    CREATE TABLE backup_1e.notification_outbox AS SELECT * FROM public.notification_outbox;
  END IF;
  IF to_regclass('backup_1e.tables') IS NULL THEN
    CREATE TABLE backup_1e.tables AS SELECT * FROM public.tables;
  END IF;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA backup_1e FROM PUBLIC, anon, authenticated;

-- 1. ENTIDADE DE SESSÃO DA CONTA
CREATE TABLE IF NOT EXISTS public.table_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  table_id uuid NOT NULL REFERENCES public.tables(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  opened_by uuid,
  closed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.table_sessions TO authenticated;
GRANT ALL ON public.table_sessions TO service_role;
ALTER TABLE public.table_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Unit members read table sessions" ON public.table_sessions;
CREATE POLICY "Unit members read table sessions"
  ON public.table_sessions FOR SELECT TO authenticated
  USING (public.has_unit_access(auth.uid(), unit_id));

-- no máximo UMA sessão aberta por mesa
CREATE UNIQUE INDEX IF NOT EXISTS table_sessions_one_open
  ON public.table_sessions (table_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS table_sessions_table_idx ON public.table_sessions (table_id, opened_at DESC);

DROP TRIGGER IF EXISTS table_sessions_updated_at ON public.table_sessions;
CREATE TRIGGER table_sessions_updated_at BEFORE UPDATE ON public.table_sessions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 2. VÍNCULO DOS REGISTROS
ALTER TABLE public.orders               ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES public.table_sessions(id);
ALTER TABLE public.bill_payments        ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES public.table_sessions(id);
ALTER TABLE public.notification_outbox  ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES public.table_sessions(id);

CREATE INDEX IF NOT EXISTS orders_session_idx        ON public.orders (session_id);
CREATE INDEX IF NOT EXISTS bill_payments_session_idx ON public.bill_payments (session_id);

-- 3. ABERTURA ATÔMICA DA SESSÃO
CREATE OR REPLACE FUNCTION public.get_or_open_table_session(_table_id uuid, _opened_by uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  _t public.tables;
  _sid uuid;
BEGIN
  SELECT * INTO _t FROM public.tables WHERE id = _table_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TABLE_NOT_FOUND'; END IF;

  SELECT id INTO _sid FROM public.table_sessions
   WHERE table_id = _table_id AND status = 'open' LIMIT 1;
  IF _sid IS NOT NULL THEN RETURN _sid; END IF;

  INSERT INTO public.table_sessions (unit_id, table_id, status, opened_by)
  VALUES (_t.unit_id, _table_id, 'open', _opened_by)
  RETURNING id INTO _sid;
  RETURN _sid;
END; $$;

REVOKE ALL ON FUNCTION public.get_or_open_table_session(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 4. BACKFILL CONSERVADOR
DO $$
DECLARE
  _rec record;
  _sid uuid;
BEGIN
  -- 4a. sessões ABERTAS: apenas mesas com pedidos realmente ativos
  FOR _rec IN
    SELECT table_id, unit_id, min(created_at) AS first_at
      FROM public.orders
     WHERE table_id IS NOT NULL
       AND session_id IS NULL
       AND status IN ('pending','preparing','ready','delivered')
     GROUP BY table_id, unit_id
  LOOP
    INSERT INTO public.table_sessions (unit_id, table_id, status, opened_at)
    VALUES (_rec.unit_id, _rec.table_id, 'open', _rec.first_at)
    ON CONFLICT DO NOTHING;

    SELECT id INTO _sid FROM public.table_sessions
     WHERE table_id = _rec.table_id AND status = 'open' LIMIT 1;

    UPDATE public.orders SET session_id = _sid
     WHERE table_id = _rec.table_id AND session_id IS NULL
       AND status IN ('pending','preparing','ready','delivered');

    -- pagamentos só quando pertencem comprovadamente à ocupação atual
    UPDATE public.bill_payments SET session_id = _sid
     WHERE table_id = _rec.table_id AND session_id IS NULL
       AND coalesce(is_legacy, false) = false
       AND status = 'pending'
       AND created_at >= _rec.first_at;
  END LOOP;

  -- 4b. sessões HISTÓRICAS fechadas: pedidos concluídos/cancelados e pagamentos antigos
  FOR _rec IN
    SELECT table_id, unit_id,
           min(created_at) AS first_at, max(created_at) AS last_at
      FROM (
        SELECT table_id, unit_id, created_at FROM public.orders
         WHERE table_id IS NOT NULL AND session_id IS NULL
        UNION ALL
        SELECT table_id, unit_id, created_at FROM public.bill_payments
         WHERE session_id IS NULL
      ) s
     GROUP BY table_id, unit_id
  LOOP
    INSERT INTO public.table_sessions (unit_id, table_id, status, opened_at, closed_at)
    VALUES (_rec.unit_id, _rec.table_id, 'closed', _rec.first_at, _rec.last_at)
    RETURNING id INTO _sid;

    UPDATE public.orders SET session_id = _sid
     WHERE table_id = _rec.table_id AND session_id IS NULL;
    UPDATE public.bill_payments SET session_id = _sid
     WHERE table_id = _rec.table_id AND session_id IS NULL;
  END LOOP;

  UPDATE public.notification_outbox o
     SET session_id = p.session_id
    FROM public.bill_payments p
   WHERE o.payment_id = p.id AND o.session_id IS NULL;
END $$;

-- 5. PEDIDO PÚBLICO DE MESA → sessão aberta obtida no servidor
CREATE OR REPLACE FUNCTION public.create_public_table_order(_table_token text, _items jsonb, _customer_name text DEFAULT NULL::text, _customer_phone text DEFAULT NULL::text, _payment_method text DEFAULT NULL::text, _change_for numeric DEFAULT NULL::numeric)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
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
  _session_id uuid;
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

  -- sessão SEMPRE resolvida no servidor (atômica)
  _session_id := public.get_or_open_table_session(_table.id, NULL);

  INSERT INTO public.orders (unit_id, table_id, session_id, channel, status, total_price,
                             customer_name, customer_phone, payment_method, change_for)
  VALUES (_table.unit_id, _table.id, _session_id, 'table', 'pending', 0,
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
    'session_id', _session_id,
    'total_price', _total,
    'tracking_token', _order.tracking_token
  );
END; $function$;

-- 6. PAGAMENTO DA CONTA — isolado pela sessão aberta
CREATE OR REPLACE FUNCTION public.create_bill_payment_secure(_table_token text, _amount numeric, _customer_name text, _customer_phone text, _payment_method text, _split_type text, _split_details jsonb, _idempotency_key text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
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
  _session_id uuid;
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

  PERFORM 1 FROM public.tables WHERE id = _table.id FOR UPDATE;

  IF _idempotency_key IS NOT NULL THEN
    SELECT * INTO _payment FROM public.bill_payments
      WHERE idempotency_key = _idempotency_key AND table_id = _table.id;
    IF FOUND THEN
      RETURN jsonb_build_object('payment_id', _payment.id, 'status', _payment.status,
                                'amount', _payment.amount, 'duplicate', true);
    END IF;
  END IF;

  -- só existe conta quando há uma sessão aberta com pedidos ativos
  SELECT id INTO _session_id FROM public.table_sessions
   WHERE table_id = _table.id AND status = 'open' LIMIT 1;
  IF _session_id IS NULL THEN RAISE EXCEPTION 'NO_OPEN_BILL'; END IF;

  SELECT coalesce(sum(total_price),0) INTO _bill_total
    FROM public.orders
   WHERE session_id = _session_id
     AND status IN ('pending','preparing','ready','delivered');

  IF _bill_total <= 0 THEN RAISE EXCEPTION 'NO_OPEN_BILL'; END IF;

  SELECT coalesce(sum(amount),0) INTO _registered
    FROM public.bill_payments
   WHERE session_id = _session_id AND status IN ('pending','confirmed');

  _remaining := _bill_total - _registered;
  IF _amount > _remaining + 0.01 THEN RAISE EXCEPTION 'AMOUNT_EXCEEDS_BALANCE'; END IF;

  BEGIN
    INSERT INTO public.bill_payments (table_id, unit_id, session_id, amount, customer_name, customer_phone,
                                      payment_method, split_type, split_details, status, idempotency_key)
    VALUES (_table.id, _table.unit_id, _session_id, _amount, _name, _phone, _method, _split,
            coalesce(_split_details, '{}'::jsonb), 'pending', _idempotency_key)
    RETURNING * INTO _payment;
  EXCEPTION WHEN unique_violation THEN
    SELECT * INTO _payment FROM public.bill_payments
      WHERE idempotency_key = _idempotency_key AND table_id = _table.id;
    RETURN jsonb_build_object('payment_id', _payment.id, 'status', _payment.status,
                              'amount', _payment.amount, 'duplicate', true);
  END;

  RETURN jsonb_build_object('payment_id', _payment.id, 'status', _payment.status,
                            'amount', _payment.amount, 'remaining', _remaining - _amount,
                            'session_id', _session_id, 'duplicate', false);
END; $function$;

-- 7. DECISÃO DO OPERADOR — fecha somente a sessão do pagamento
CREATE OR REPLACE FUNCTION public.decide_bill_payment(_payment_id uuid, _approve boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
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
    INSERT INTO public.notification_outbox (unit_id, payment_id, session_id, type, status)
    VALUES (_p.unit_id, _p.id, _p.session_id, 'bill_payment_confirmed', 'pending')
    ON CONFLICT (payment_id, type) WHERE payment_id IS NOT NULL DO NOTHING;

    IF _p.session_id IS NOT NULL THEN
      SELECT coalesce(sum(total_price),0) INTO _bill_total
        FROM public.orders
       WHERE session_id = _p.session_id
         AND status IN ('pending','preparing','ready','delivered');

      SELECT coalesce(sum(amount),0) INTO _confirmed
        FROM public.bill_payments
       WHERE session_id = _p.session_id AND status = 'confirmed';

      IF _bill_total > 0 AND _confirmed + 0.01 >= _bill_total THEN
        UPDATE public.orders SET status = 'completed'
         WHERE session_id = _p.session_id
           AND status IN ('pending','preparing','ready','delivered');
        UPDATE public.table_sessions
           SET status = 'closed', closed_at = now(), closed_by = _uid
         WHERE id = _p.session_id AND status = 'open';
        UPDATE public.tables SET status = 'free' WHERE id = _p.table_id;
        _closed := true;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, metadata)
  VALUES (CASE WHEN _approve THEN 'Pagamento de conta confirmado' ELSE 'Pagamento de conta rejeitado' END,
          'payment', _uid, _p.unit_id, 'info',
          jsonb_build_object('payment_id', _p.id, 'table_id', _p.table_id,
                             'session_id', _p.session_id,
                             'amount', _p.amount, 'bill_closed', _closed));

  RETURN jsonb_build_object('ok', true, 'approved', _approve, 'bill_closed', _closed,
                            'session_id', _p.session_id, 'receipt_queued', _approve);
END; $function$;

-- 8. COMPROVANTE — sempre pela sessão do próprio pagamento
CREATE OR REPLACE FUNCTION public.claim_bill_payment_receipt(_payment_id uuid, _table_token text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _p public.bill_payments;
  _table public.tables;
  _o public.notification_outbox;
  _lease uuid := gen_random_uuid();
  _bill_total numeric;
  _confirmed numeric;
  _pending numeric;
  _count int;
  _lease_ttl interval := interval '2 minutes';
BEGIN
  SELECT * INTO _p FROM public.bill_payments WHERE id = _payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_NOT_FOUND'; END IF;

  IF _table_token IS NOT NULL THEN
    IF length(_table_token) < 16 THEN RAISE EXCEPTION 'INVALID_TABLE_TOKEN'; END IF;
    SELECT * INTO _table FROM public.tables WHERE public_token = _table_token;
    IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_TABLE_TOKEN'; END IF;
    IF _p.table_id <> _table.id THEN RAISE EXCEPTION 'PAYMENT_TABLE_MISMATCH'; END IF;
  END IF;

  IF _p.status <> 'confirmed' THEN RAISE EXCEPTION 'PAYMENT_NOT_CONFIRMED'; END IF;

  INSERT INTO public.notification_outbox (unit_id, payment_id, session_id, type, status)
  VALUES (_p.unit_id, _p.id, _p.session_id, 'bill_payment_confirmed', 'pending')
  ON CONFLICT (payment_id, type) WHERE payment_id IS NOT NULL DO NOTHING;

  SELECT * INTO _o FROM public.notification_outbox
   WHERE payment_id = _p.id AND type = 'bill_payment_confirmed' FOR UPDATE;

  IF _o.status = 'sent' THEN RAISE EXCEPTION 'ALREADY_SENT'; END IF;
  IF _o.status = 'processing' AND _o.locked_at IS NOT NULL AND _o.locked_at > now() - _lease_ttl THEN
    RAISE EXCEPTION 'RECEIPT_IN_PROGRESS';
  END IF;

  UPDATE public.notification_outbox
     SET status = 'processing', lease_id = _lease, locked_at = now(),
         attempts = attempts + 1, last_error = NULL,
         session_id = coalesce(session_id, _p.session_id)
   WHERE id = _o.id;

  -- Totais SEMPRE da sessão do pagamento (nunca da ocupação atual da mesa)
  SELECT coalesce(sum(total_price),0) INTO _bill_total
    FROM public.orders
   WHERE session_id = _p.session_id
     AND status IN ('pending','preparing','ready','delivered','completed');

  SELECT coalesce(sum(amount) FILTER (WHERE status = 'confirmed'),0),
         coalesce(sum(amount) FILTER (WHERE status = 'pending'),0),
         count(*) FILTER (WHERE status = 'confirmed')
    INTO _confirmed, _pending, _count
    FROM public.bill_payments
   WHERE session_id = _p.session_id;

  RETURN jsonb_build_object(
    'outbox_id', _o.id,
    'lease', _lease,
    'payment_id', _p.id,
    'unit_id', _p.unit_id,
    'table_id', _p.table_id,
    'session_id', _p.session_id,
    'amount', _p.amount,
    'status', _p.status,
    'customer_name', coalesce(_p.customer_name, 'Cliente'),
    'customer_phone', _p.customer_phone,
    'split_type', coalesce(_p.split_type, 'custom'),
    'total_amount', _bill_total,
    'total_paid', _confirmed,
    'total_awaiting', _pending,
    'remaining_balance', GREATEST(0, _bill_total - _confirmed),
    'payments_count', _count
  );
END; $function$;

-- 9. STRIPE — lease obrigatório
DROP FUNCTION IF EXISTS public.stripe_apply_payment(text, text, uuid, uuid, numeric, text);

CREATE OR REPLACE FUNCTION public.stripe_fail_event(_event_id text, _reason text, _lease uuid DEFAULT NULL::uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _n int;
BEGIN
  IF _lease IS NULL THEN RAISE EXCEPTION 'LEASE_REQUIRED'; END IF;
  UPDATE public.stripe_webhook_events
     SET status = 'failed', locked_at = NULL, lease_id = NULL,
         last_error = left(coalesce(_reason,''), 300)
   WHERE event_id = _event_id
     AND status = 'processing'
     AND lease_id = _lease;
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n > 0;
END; $function$;

CREATE OR REPLACE FUNCTION public.stripe_finish_event(_event_id text, _reason text DEFAULT NULL::text, _lease uuid DEFAULT NULL::uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _n int;
BEGIN
  IF _lease IS NULL THEN RAISE EXCEPTION 'LEASE_REQUIRED'; END IF;
  UPDATE public.stripe_webhook_events
     SET status = 'processed', locked_at = NULL, lease_id = NULL,
         last_error = left(coalesce(_reason,''), 300)
   WHERE event_id = _event_id
     AND status = 'processing'
     AND lease_id = _lease;
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n > 0;
END; $function$;

CREATE OR REPLACE FUNCTION public.stripe_apply_payment(_event_id text, _session_id text, _order_id uuid, _unit_id uuid, _amount numeric, _currency text, _lease uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _order public.orders;
  _inserted boolean := false;
  _existing_event text;
  _ev public.stripe_webhook_events;
BEGIN
  IF _lease IS NULL THEN RAISE EXCEPTION 'LEASE_REQUIRED'; END IF;

  SELECT * INTO _ev FROM public.stripe_webhook_events
   WHERE event_id = _event_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EVENT_NOT_FOUND'; END IF;
  IF _ev.status = 'processed' THEN
    RETURN jsonb_build_object('ok', true, 'payment_inserted', false, 'already_processed', true);
  END IF;
  IF _ev.status <> 'processing' OR _ev.lease_id IS DISTINCT FROM _lease THEN
    RAISE EXCEPTION 'LEASE_MISMATCH';
  END IF;

  SELECT * INTO _order FROM public.orders
   WHERE id = _order_id AND unit_id = _unit_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;

  SELECT event_id INTO _existing_event FROM public.stripe_webhook_events
   WHERE session_id = _session_id AND event_id <> _event_id AND status = 'processed'
   LIMIT 1;

  IF _existing_event IS NOT NULL THEN
    UPDATE public.stripe_webhook_events
       SET status = 'processed', locked_at = NULL, lease_id = NULL,
           order_id = _order_id, unit_id = _unit_id, last_error = 'duplicate_session'
     WHERE event_id = _event_id AND status = 'processing' AND lease_id = _lease;
    RETURN jsonb_build_object('ok', true, 'payment_inserted', false, 'duplicate_session', true);
  END IF;

  INSERT INTO public.order_payments (order_id, method, amount, stripe_session_id)
  VALUES (_order_id, 'credit', _amount, _session_id)
  ON CONFLICT (stripe_session_id) WHERE stripe_session_id IS NOT NULL DO NOTHING;
  _inserted := FOUND;

  IF _order.status = 'pending' THEN
    UPDATE public.orders SET status = 'preparing' WHERE id = _order_id;
  END IF;

  BEGIN
    UPDATE public.stripe_webhook_events
       SET status = 'processed', locked_at = NULL, lease_id = NULL,
           session_id = _session_id, order_id = _order_id, unit_id = _unit_id,
           amount_total = _amount, currency = _currency, last_error = NULL
     WHERE event_id = _event_id AND status = 'processing' AND lease_id = _lease;
  EXCEPTION WHEN unique_violation THEN
    UPDATE public.stripe_webhook_events
       SET status = 'processed', locked_at = NULL, lease_id = NULL,
           order_id = _order_id, unit_id = _unit_id, last_error = 'duplicate_session'
     WHERE event_id = _event_id AND status = 'processing' AND lease_id = _lease;
    RETURN jsonb_build_object('ok', true, 'payment_inserted', false, 'duplicate_session', true);
  END;

  RETURN jsonb_build_object('ok', true, 'payment_inserted', _inserted, 'duplicate_session', false);
END; $function$;

REVOKE ALL ON FUNCTION public.stripe_apply_payment(text, text, uuid, uuid, numeric, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stripe_fail_event(text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stripe_finish_event(text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_bill_payment_receipt(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_bill_payment_secure(text, numeric, text, text, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_public_table_order(text, jsonb, text, text, text, numeric) FROM PUBLIC, anon, authenticated;