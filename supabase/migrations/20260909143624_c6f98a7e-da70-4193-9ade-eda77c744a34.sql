-- ============================================================
-- CORREÇÃO 1C — backups
-- ============================================================
CREATE SCHEMA IF NOT EXISTS backup_1c;
REVOKE ALL ON SCHEMA backup_1c FROM anon, authenticated, PUBLIC;

CREATE TABLE IF NOT EXISTS backup_1c.bill_payments_20260909 AS
  SELECT * FROM public.bill_payments;
CREATE TABLE IF NOT EXISTS backup_1c.order_payments_20260909 AS
  SELECT * FROM public.order_payments;
CREATE TABLE IF NOT EXISTS backup_1c.stripe_webhook_events_20260909 AS
  SELECT * FROM public.stripe_webhook_events;

-- ============================================================
-- Reconciliação dos pagamentos históricos
-- ============================================================
ALTER TABLE public.bill_payments
  ADD COLUMN IF NOT EXISTS is_legacy boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS notification_sent_at timestamptz;

-- Pagamentos criados ANTES da introdução do fluxo de status (1B, 2026-09-09)
-- eram, por definição do fluxo antigo, pagamentos já efetivados no caixa.
-- Eles voltam a "confirmed" e ficam marcados como históricos para nunca
-- aparecerem na fila de confirmação do operador.
UPDATE public.bill_payments
   SET status = 'confirmed',
       confirmed_at = COALESCE(confirmed_at, created_at),
       is_legacy = true
 WHERE created_at < TIMESTAMPTZ '2026-09-09 00:00:00+00'
   AND status = 'pending';

-- ============================================================
-- order_payments: referência única à sessão Stripe
-- ============================================================
ALTER TABLE public.order_payments
  ADD COLUMN IF NOT EXISTS stripe_session_id text;

CREATE UNIQUE INDEX IF NOT EXISTS order_payments_stripe_session_uidx
  ON public.order_payments (stripe_session_id)
  WHERE stripe_session_id IS NOT NULL;

-- ============================================================
-- stripe_webhook_events: estado processing adquirido atomicamente
-- ============================================================
ALTER TABLE public.stripe_webhook_events
  ADD COLUMN IF NOT EXISTS locked_at timestamptz,
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error text;

CREATE INDEX IF NOT EXISTS stripe_webhook_events_status_idx
  ON public.stripe_webhook_events (status, locked_at);

-- Reivindica o evento. Retorna:
--   'duplicate' -> já processado, responder 200
--   'claimed'   -> pode processar (novo, failed ou received retomado)
--   'busy'      -> outra instância está processando agora, responder 500 p/ retry
CREATE OR REPLACE FUNCTION public.stripe_claim_event(_event_id text, _event_type text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _row public.stripe_webhook_events;
  _stale interval := interval '5 minutes';
BEGIN
  INSERT INTO public.stripe_webhook_events (event_id, event_type, status, locked_at, attempts)
  VALUES (_event_id, _event_type, 'processing', now(), 1)
  ON CONFLICT (event_id) DO NOTHING;

  IF FOUND THEN
    RETURN 'claimed';
  END IF;

  SELECT * INTO _row FROM public.stripe_webhook_events
   WHERE event_id = _event_id FOR UPDATE;

  IF _row.status = 'processed' THEN
    RETURN 'duplicate';
  END IF;

  IF _row.status = 'processing' AND _row.locked_at IS NOT NULL AND _row.locked_at > now() - _stale THEN
    RETURN 'busy';
  END IF;

  -- received / failed / processing travado -> retomada segura
  UPDATE public.stripe_webhook_events
     SET status = 'processing', locked_at = now(), attempts = attempts + 1
   WHERE event_id = _event_id;

  RETURN 'claimed';
END;
$$;

CREATE OR REPLACE FUNCTION public.stripe_fail_event(_event_id text, _reason text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  UPDATE public.stripe_webhook_events
     SET status = 'failed', locked_at = NULL, last_error = left(coalesce(_reason,''), 300)
   WHERE event_id = _event_id;
$$;

-- Marca como processado sem efeito financeiro (evento ignorado / sem pedido / divergência)
CREATE OR REPLACE FUNCTION public.stripe_finish_event(_event_id text, _reason text DEFAULT NULL)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  UPDATE public.stripe_webhook_events
     SET status = 'processed', locked_at = NULL, last_error = left(coalesce(_reason,''), 300)
   WHERE event_id = _event_id;
$$;

-- Aplica pagamento + pedido + conclusão do evento numa ÚNICA transação.
CREATE OR REPLACE FUNCTION public.stripe_apply_payment(
  _event_id text,
  _session_id text,
  _order_id uuid,
  _unit_id uuid,
  _amount numeric,
  _currency text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _order public.orders;
  _inserted boolean := false;
BEGIN
  SELECT * INTO _order FROM public.orders
   WHERE id = _order_id AND unit_id = _unit_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  -- A unicidade de stripe_session_id impede pagamento duplicado mesmo que
  -- a repetição do Stripe ocorra depois de uma falha pós-inserção.
  INSERT INTO public.order_payments (order_id, method, amount, stripe_session_id)
  VALUES (_order_id, 'credit', _amount, _session_id)
  ON CONFLICT (stripe_session_id) WHERE stripe_session_id IS NOT NULL DO NOTHING;

  _inserted := FOUND;

  IF _order.status = 'pending' THEN
    UPDATE public.orders SET status = 'preparing' WHERE id = _order_id;
  END IF;

  UPDATE public.stripe_webhook_events
     SET status = 'processed',
         locked_at = NULL,
         session_id = _session_id,
         order_id = _order_id,
         unit_id = _unit_id,
         amount_total = _amount,
         currency = _currency,
         last_error = NULL
   WHERE event_id = _event_id;

  RETURN jsonb_build_object('ok', true, 'payment_inserted', _inserted);
END;
$$;

-- ============================================================
-- hit_rate_limit atômico (advisory lock transacional)
-- ============================================================
CREATE OR REPLACE FUNCTION public.hit_rate_limit(_bucket text, _key text, _limit integer, _window_seconds integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _count int;
BEGIN
  -- Serializa requisições concorrentes do mesmo bucket/chave.
  PERFORM pg_advisory_xact_lock(hashtext(_bucket || ':' || _key));

  DELETE FROM public.public_request_log
   WHERE created_at < now() - interval '1 day';

  SELECT count(*) INTO _count
    FROM public.public_request_log
   WHERE bucket = _bucket AND key = _key
     AND created_at > now() - make_interval(secs => _window_seconds);

  IF _count >= _limit THEN RETURN false; END IF;

  INSERT INTO public.public_request_log (bucket, key) VALUES (_bucket, _key);
  RETURN true;
END;
$$;

-- ============================================================
-- create_bill_payment_secure: idempotência revalidada após o bloqueio
-- ============================================================
CREATE OR REPLACE FUNCTION public.create_bill_payment_secure(
  _table_token text, _amount numeric, _customer_name text, _customer_phone text,
  _payment_method text, _split_type text, _split_details jsonb, _idempotency_key text)
RETURNS jsonb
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

  -- 1ª verificação (barata, sem bloqueio)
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

  -- Bloqueia a conta da mesa: a partir daqui só uma chamada por vez avança.
  PERFORM 1 FROM public.tables WHERE id = _table.id FOR UPDATE;

  -- 2ª verificação, JÁ com a mesa bloqueada: duas chamadas simultâneas com a
  -- mesma chave devolvem o mesmo pagamento em vez de violar a chave única.
  IF _idempotency_key IS NOT NULL THEN
    SELECT * INTO _payment FROM public.bill_payments
      WHERE idempotency_key = _idempotency_key AND table_id = _table.id;
    IF FOUND THEN
      RETURN jsonb_build_object('payment_id', _payment.id, 'status', _payment.status,
                                'amount', _payment.amount, 'duplicate', true);
    END IF;
  END IF;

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

  BEGIN
    INSERT INTO public.bill_payments (table_id, unit_id, amount, customer_name, customer_phone,
                                      payment_method, split_type, split_details, status, idempotency_key)
    VALUES (_table.id, _table.unit_id, _amount, _name, _phone, _method, _split,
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
                            'duplicate', false);
END;
$$;

-- ============================================================
-- Comprovante parcial: valores do banco + envio único por pagamento
-- ============================================================
CREATE OR REPLACE FUNCTION public.claim_bill_payment_notification(_payment_id uuid, _table_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _table public.tables;
  _p public.bill_payments;
  _bill_total numeric;
  _confirmed numeric;
  _pending numeric;
  _count int;
BEGIN
  IF _table_token IS NULL OR length(_table_token) < 16 THEN
    RAISE EXCEPTION 'INVALID_TABLE_TOKEN';
  END IF;
  SELECT * INTO _table FROM public.tables WHERE public_token = _table_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_TABLE_TOKEN'; END IF;

  SELECT * INTO _p FROM public.bill_payments WHERE id = _payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_NOT_FOUND'; END IF;
  IF _p.table_id <> _table.id THEN RAISE EXCEPTION 'PAYMENT_TABLE_MISMATCH'; END IF;
  IF _p.status IN ('rejected','cancelled') THEN RAISE EXCEPTION 'PAYMENT_NOT_ELIGIBLE'; END IF;
  IF _p.notification_sent_at IS NOT NULL THEN RAISE EXCEPTION 'ALREADY_NOTIFIED'; END IF;

  UPDATE public.bill_payments SET notification_sent_at = now() WHERE id = _p.id;

  SELECT coalesce(sum(total_price),0) INTO _bill_total
    FROM public.orders
   WHERE table_id = _table.id
     AND status IN ('pending','preparing','ready','delivered');

  SELECT coalesce(sum(amount) FILTER (WHERE status = 'confirmed'),0),
         coalesce(sum(amount) FILTER (WHERE status = 'pending'),0),
         count(*)
    INTO _confirmed, _pending, _count
    FROM public.bill_payments
   WHERE table_id = _table.id;

  RETURN jsonb_build_object(
    'payment_id', _p.id,
    'unit_id', _p.unit_id,
    'amount', _p.amount,
    'status', _p.status,
    'customer_name', coalesce(_p.customer_name, 'Cliente'),
    'customer_phone', _p.customer_phone,
    'split_type', coalesce(_p.split_type, 'custom'),
    'total_amount', _bill_total,
    'total_paid', _confirmed,
    'remaining_balance', GREATEST(0, _bill_total - _confirmed - _pending),
    'payments_count', _count
  );
END;
$$;

-- ============================================================
-- Permissões: todas estas rotinas são exclusivas do service role
-- ============================================================
REVOKE ALL ON FUNCTION public.stripe_claim_event(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stripe_fail_event(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stripe_finish_event(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stripe_apply_payment(text, text, uuid, uuid, numeric, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_bill_payment_notification(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_bill_payment_secure(text, numeric, text, text, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hit_rate_limit(text, text, integer, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.stripe_claim_event(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.stripe_fail_event(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.stripe_finish_event(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.stripe_apply_payment(text, text, uuid, uuid, numeric, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_bill_payment_notification(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_bill_payment_secure(text, numeric, text, text, text, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.hit_rate_limit(text, text, integer, integer) TO service_role;