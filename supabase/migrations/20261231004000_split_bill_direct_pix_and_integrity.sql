-- =============================================================================
-- DIVISÃO DE CONTA COM PIX DIRETO POR UNIDADE + VALIDAÇÕES EM CENTAVOS NO SERVIDOR
-- Preserva Stripe legado desativado e Asaas de assinatura em Sandbox.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.create_bill_payment_secure(
  _table_token text,
  _amount numeric,
  _customer_name text,
  _customer_phone text,
  _payment_method text,
  _split_type text,
  _split_details jsonb,
  _idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _table public.tables;
  _bill_total_cents integer;
  _registered_cents integer;
  _remaining_cents integer;
  _amount_cents integer;
  _payment public.bill_payments;
  _name text;
  _phone text;
  _method text;
  _split text;
  _session_id uuid;
  _has_unit_pix boolean := false;
  _selected_ids uuid[];
  _orders_sum_cents integer;
  _orders_found integer;
BEGIN
  IF _table_token IS NULL OR length(_table_token) < 16 THEN
    RAISE EXCEPTION 'INVALID_TABLE_TOKEN';
  END IF;

  SELECT * INTO _table FROM public.tables WHERE public_token = _table_token AND archived_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_TABLE_TOKEN'; END IF;

  IF _idempotency_key IS NOT NULL THEN
    SELECT * INTO _payment FROM public.bill_payments WHERE idempotency_key = _idempotency_key AND table_id = _table.id;
    IF FOUND THEN
      RETURN jsonb_build_object('payment_id', _payment.id, 'status', _payment.status, 'amount', _payment.amount, 'duplicate', true);
    END IF;
  END IF;

  IF NOT public.hit_rate_limit('bill_payment', _table.id::text, 20, 3600) THEN
    RAISE EXCEPTION 'RATE_LIMITED';
  END IF;

  IF _amount IS NULL OR _amount <= 0 OR _amount > 100000 OR round(_amount, 2) <> _amount THEN
    RAISE EXCEPTION 'INVALID_AMOUNT';
  END IF;
  _amount_cents := round(_amount * 100)::integer;
  IF _amount_cents <= 0 THEN RAISE EXCEPTION 'INVALID_AMOUNT'; END IF;

  -- Telefone opcional no Pix direto (evita exigir WhatsApp quando desconectado); se informado, valida formato.
  _phone := nullif(regexp_replace(coalesce(_customer_phone, ''), '\D', '', 'g'), '');
  IF _phone IS NOT NULL AND (length(_phone) < 10 OR length(_phone) > 15) THEN
    RAISE EXCEPTION 'INVALID_PHONE';
  END IF;

  _name := left(coalesce(nullif(trim(regexp_replace(coalesce(_customer_name, ''), '[<>]', '', 'g')), ''), 'Cliente'), 100);
  _method := CASE WHEN _payment_method IN ('pix', 'cash', 'credit', 'debit') THEN _payment_method ELSE 'pix' END;
  _split := CASE WHEN _split_type IN ('equal', 'by_order', 'custom') THEN _split_type ELSE 'equal' END;

  -- Quando Pix direto pelo QR público, exige chave Pix e nome do recebedor configurados na unidade.
  IF _method = 'pix' THEN
    SELECT (
      us.pix_key IS NOT NULL AND length(trim(us.pix_key)) > 0
      AND us.pix_merchant_name IS NOT NULL AND length(trim(us.pix_merchant_name)) > 0
    ) INTO _has_unit_pix
    FROM public.unit_settings us
    WHERE us.unit_id = _table.unit_id;

    IF COALESCE(_has_unit_pix, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'UNIT_PIX_NOT_CONFIGURED';
    END IF;
  END IF;

  PERFORM 1 FROM public.tables WHERE id = _table.id FOR UPDATE;

  IF _idempotency_key IS NOT NULL THEN
    SELECT * INTO _payment FROM public.bill_payments WHERE idempotency_key = _idempotency_key AND table_id = _table.id;
    IF FOUND THEN
      RETURN jsonb_build_object('payment_id', _payment.id, 'status', _payment.status, 'amount', _payment.amount, 'duplicate', true);
    END IF;
  END IF;

  SELECT id INTO _session_id
    FROM public.table_sessions
   WHERE table_id = _table.id AND unit_id = _table.unit_id AND status = 'open'
   FOR UPDATE;
  IF _session_id IS NULL THEN RAISE EXCEPTION 'NO_OPEN_BILL'; END IF;

  SELECT coalesce(round(sum(total_price) * 100), 0)::integer INTO _bill_total_cents
    FROM public.orders
   WHERE session_id = _session_id AND unit_id = _table.unit_id
     AND status IN ('pending', 'preparing', 'ready', 'delivered');
  IF _bill_total_cents <= 0 THEN RAISE EXCEPTION 'NO_OPEN_BILL'; END IF;

  SELECT coalesce(round(sum(amount) * 100), 0)::integer INTO _registered_cents
    FROM public.bill_payments
   WHERE session_id = _session_id AND status IN ('pending', 'confirmed');

  _remaining_cents := _bill_total_cents - _registered_cents;
  IF _amount_cents > _remaining_cents THEN
    RAISE EXCEPTION 'AMOUNT_EXCEEDS_BALANCE';
  END IF;

  -- Validação específica para divisão por pedido (impede cobrança duplicada do mesmo pedido)
  IF _split = 'by_order' AND jsonb_typeof(_split_details -> 'selectedOrders') = 'array' THEN
    SELECT array_agg(DISTINCT x::uuid)
      INTO _selected_ids
      FROM jsonb_array_elements_text(_split_details -> 'selectedOrders') AS t(x)
     WHERE x ~ '^[0-9a-fA-F-]{36}$';

    IF _selected_ids IS NULL OR array_length(_selected_ids, 1) IS NULL THEN
      RAISE EXCEPTION 'INVALID_SELECTED_ORDERS';
    END IF;

    -- Verifica se algum pedido selecionado já está coberto por pagamento pendente ou confirmado na sessão
    IF EXISTS (
      SELECT 1
      FROM public.bill_payments bp,
           jsonb_array_elements_text(coalesce(bp.split_details -> 'selectedOrders', '[]'::jsonb)) AS cov(oid)
      WHERE bp.session_id = _session_id
        AND bp.status IN ('pending', 'confirmed')
        AND cov.oid ~ '^[0-9a-fA-F-]{36}$'
        AND cov.oid::uuid = ANY(_selected_ids)
    ) THEN
      RAISE EXCEPTION 'ORDER_ALREADY_PAID';
    END IF;

    SELECT count(*), coalesce(round(sum(total_price) * 100), 0)::integer
      INTO _orders_found, _orders_sum_cents
      FROM public.orders
     WHERE id = ANY(_selected_ids)
       AND session_id = _session_id
       AND unit_id = _table.unit_id
       AND status IN ('pending', 'preparing', 'ready', 'delivered');

    IF _orders_found <> array_length(_selected_ids, 1) THEN
      RAISE EXCEPTION 'INVALID_SELECTED_ORDERS';
    END IF;

    IF _orders_sum_cents <> _amount_cents THEN
      RAISE EXCEPTION 'AMOUNT_MISMATCH';
    END IF;
  END IF;

  BEGIN
    INSERT INTO public.bill_payments (
      table_id, unit_id, session_id, amount, customer_name, customer_phone,
      payment_method, split_type, split_details, status, idempotency_key
    )
    VALUES (
      _table.id, _table.unit_id, _session_id, _amount_cents / 100.0, _name, _phone,
      _method, _split, coalesce(_split_details, '{}'::jsonb), 'pending', _idempotency_key
    )
    RETURNING * INTO _payment;
  EXCEPTION WHEN unique_violation THEN
    SELECT * INTO _payment FROM public.bill_payments WHERE idempotency_key = _idempotency_key AND table_id = _table.id;
    RETURN jsonb_build_object('payment_id', _payment.id, 'status', _payment.status, 'amount', _payment.amount, 'duplicate', true);
  END;

  RETURN jsonb_build_object(
    'payment_id', _payment.id,
    'status', _payment.status,
    'amount', _payment.amount,
    'remaining', (_remaining_cents - _amount_cents) / 100.0,
    'session_id', _session_id,
    'duplicate', false
  );
END;
$function$;

-- Hardening de decide_bill_payment: precisão em centavos e só fecha/libera mesa quando saldo confirmado = 0 E sem entregas pendentes
CREATE OR REPLACE FUNCTION public.decide_bill_payment(_payment_id uuid, _approve boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _p public.bill_payments;
  _bill_total_cents integer;
  _confirmed_cents integer;
  _undelivered_count integer := 0;
  _closed boolean := false;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;

  SELECT * INTO _p FROM public.bill_payments WHERE id = _payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_NOT_FOUND'; END IF;
  IF NOT public.can_receive_order_payment(_uid, _p.unit_id) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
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
      SELECT coalesce(round(sum(total_price) * 100), 0)::integer INTO _bill_total_cents
        FROM public.orders
       WHERE session_id = _p.session_id
         AND status IN ('pending','preparing','ready','delivered');

      SELECT coalesce(round(sum(amount) * 100), 0)::integer INTO _confirmed_cents
        FROM public.bill_payments
       WHERE session_id = _p.session_id AND status = 'confirmed';

      SELECT count(*)::integer INTO _undelivered_count
        FROM public.orders
       WHERE session_id = _p.session_id
         AND status IN ('pending','preparing','ready');

      IF _bill_total_cents > 0 AND _confirmed_cents >= _bill_total_cents AND _undelivered_count = 0 THEN
        UPDATE public.orders SET status = 'completed'
         WHERE session_id = _p.session_id
           AND status = 'delivered';
        UPDATE public.table_sessions
           SET status = 'closed', closed_at = now(), closed_by = _uid
         WHERE id = _p.session_id AND status = 'open';
        UPDATE public.tables SET status = 'free', occupied_at = NULL WHERE id = _p.table_id;
        _closed := true;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, metadata)
  VALUES (CASE WHEN _approve THEN 'Pagamento de conta confirmado' ELSE 'Pagamento de conta rejeitado' END,
          'payment', _uid, _p.unit_id, 'info',
          jsonb_build_object('payment_id', _p.id, 'table_id', _p.table_id,
                             'session_id', _p.session_id,
                             'amount', _p.amount, 'bill_closed', _closed,
                             'undelivered_orders', _undelivered_count));

  RETURN jsonb_build_object('ok', true, 'approved', _approve, 'bill_closed', _closed,
                            'undelivered_orders', _undelivered_count,
                            'session_id', _p.session_id, 'receipt_queued', _approve);
END;
$function$;
