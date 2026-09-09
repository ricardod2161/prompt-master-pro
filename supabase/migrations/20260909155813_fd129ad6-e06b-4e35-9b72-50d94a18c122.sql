-- ========== 1D · BACKUP PRIVADO ==========
CREATE SCHEMA IF NOT EXISTS backup_1d;
REVOKE ALL ON SCHEMA backup_1d FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS backup_1d.bill_payments_1d AS SELECT * FROM public.bill_payments;
CREATE TABLE IF NOT EXISTS backup_1d.stripe_webhook_events_1d AS SELECT * FROM public.stripe_webhook_events;
CREATE TABLE IF NOT EXISTS backup_1d.order_payments_1d AS SELECT * FROM public.order_payments;
REVOKE ALL ON ALL TABLES IN SCHEMA backup_1d FROM PUBLIC, anon, authenticated;

-- ========== 1D · OUTBOX DE NOTIFICAÇÕES ==========
CREATE TABLE IF NOT EXISTS public.notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  payment_id uuid REFERENCES public.bill_payments(id) ON DELETE CASCADE,
  type text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  lease_id uuid,
  locked_at timestamptz,
  sent_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notification_outbox_status_chk
    CHECK (status IN ('pending','processing','sent','failed'))
);

GRANT SELECT ON public.notification_outbox TO authenticated;
GRANT ALL ON public.notification_outbox TO service_role;
ALTER TABLE public.notification_outbox ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Unit members read notification outbox" ON public.notification_outbox;
CREATE POLICY "Unit members read notification outbox"
  ON public.notification_outbox FOR SELECT TO authenticated
  USING (public.has_unit_access(auth.uid(), unit_id));

CREATE UNIQUE INDEX IF NOT EXISTS notification_outbox_payment_type_uniq
  ON public.notification_outbox(payment_id, type) WHERE payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notification_outbox_pending_idx
  ON public.notification_outbox(status, created_at);

DROP TRIGGER IF EXISTS notification_outbox_updated_at ON public.notification_outbox;
CREATE TRIGGER notification_outbox_updated_at
  BEFORE UPDATE ON public.notification_outbox
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ========== 1D · DECISÃO DO OPERADOR ENFILEIRA O COMPROVANTE ==========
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
  _outbox_id uuid;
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
    -- Solicitação durável de comprovante (uma por pagamento)
    INSERT INTO public.notification_outbox (unit_id, payment_id, type, status)
    VALUES (_p.unit_id, _p.id, 'bill_payment_confirmed', 'pending')
    ON CONFLICT (payment_id, type) WHERE payment_id IS NOT NULL DO NOTHING
    RETURNING id INTO _outbox_id;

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

  RETURN jsonb_build_object('ok', true, 'approved', _approve, 'bill_closed', _closed,
                            'receipt_queued', _approve);
END; $function$;

-- ========== 1D · CLAIM DO COMPROVANTE (somente confirmados) ==========
DROP FUNCTION IF EXISTS public.claim_bill_payment_notification(uuid, text);

CREATE OR REPLACE FUNCTION public.claim_bill_payment_receipt(_payment_id uuid, _table_token text DEFAULT NULL)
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

  INSERT INTO public.notification_outbox (unit_id, payment_id, type, status)
  VALUES (_p.unit_id, _p.id, 'bill_payment_confirmed', 'pending')
  ON CONFLICT (payment_id, type) WHERE payment_id IS NOT NULL DO NOTHING;

  SELECT * INTO _o FROM public.notification_outbox
   WHERE payment_id = _p.id AND type = 'bill_payment_confirmed' FOR UPDATE;

  IF _o.status = 'sent' THEN RAISE EXCEPTION 'ALREADY_SENT'; END IF;
  IF _o.status = 'processing' AND _o.locked_at IS NOT NULL AND _o.locked_at > now() - _lease_ttl THEN
    RAISE EXCEPTION 'RECEIPT_IN_PROGRESS';
  END IF;

  UPDATE public.notification_outbox
     SET status = 'processing', lease_id = _lease, locked_at = now(),
         attempts = attempts + 1, last_error = NULL
   WHERE id = _o.id;

  SELECT coalesce(sum(total_price),0) INTO _bill_total
    FROM public.orders
   WHERE table_id = _p.table_id
     AND status IN ('pending','preparing','ready','delivered','completed');

  SELECT coalesce(sum(amount) FILTER (WHERE status = 'confirmed'),0),
         coalesce(sum(amount) FILTER (WHERE status = 'pending'),0),
         count(*) FILTER (WHERE status = 'confirmed')
    INTO _confirmed, _pending, _count
    FROM public.bill_payments
   WHERE table_id = _p.table_id;

  RETURN jsonb_build_object(
    'outbox_id', _o.id,
    'lease', _lease,
    'payment_id', _p.id,
    'unit_id', _p.unit_id,
    'table_id', _p.table_id,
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

CREATE OR REPLACE FUNCTION public.complete_bill_payment_receipt(
  _outbox_id uuid, _lease uuid, _success boolean, _error text DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _o public.notification_outbox;
BEGIN
  SELECT * INTO _o FROM public.notification_outbox
   WHERE id = _outbox_id AND lease_id = _lease AND status = 'processing' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  IF _success THEN
    UPDATE public.notification_outbox
       SET status = 'sent', sent_at = now(), locked_at = NULL, lease_id = NULL, last_error = NULL
     WHERE id = _o.id;
    UPDATE public.bill_payments SET notification_sent_at = now()
     WHERE id = _o.payment_id AND notification_sent_at IS NULL;
  ELSE
    UPDATE public.notification_outbox
       SET status = 'failed', locked_at = NULL, lease_id = NULL,
           last_error = left(coalesce(_error,'unknown'), 300)
     WHERE id = _o.id;
  END IF;
  RETURN true;
END; $function$;

REVOKE ALL ON FUNCTION public.claim_bill_payment_receipt(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_bill_payment_receipt(uuid, uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_bill_payment_receipt(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_bill_payment_receipt(uuid, uuid, boolean, text) TO service_role;

-- ========== 1D · LEDGER STRIPE COM LEASE ==========
ALTER TABLE public.stripe_webhook_events ADD COLUMN IF NOT EXISTS lease_id uuid;

DROP FUNCTION IF EXISTS public.stripe_claim_event(text, text);
CREATE OR REPLACE FUNCTION public.stripe_claim_event(_event_id text, _event_type text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _row public.stripe_webhook_events;
  _stale interval := interval '5 minutes';
  _lease uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.stripe_webhook_events (event_id, event_type, status, locked_at, attempts, lease_id)
  VALUES (_event_id, _event_type, 'processing', now(), 1, _lease)
  ON CONFLICT (event_id) DO NOTHING;

  IF FOUND THEN
    RETURN jsonb_build_object('result', 'claimed', 'lease', _lease);
  END IF;

  SELECT * INTO _row FROM public.stripe_webhook_events
   WHERE event_id = _event_id FOR UPDATE;

  IF _row.status = 'processed' THEN
    RETURN jsonb_build_object('result', 'duplicate');
  END IF;

  IF _row.status = 'processing' AND _row.locked_at IS NOT NULL AND _row.locked_at > now() - _stale THEN
    RETURN jsonb_build_object('result', 'busy');
  END IF;

  UPDATE public.stripe_webhook_events
     SET status = 'processing', locked_at = now(), attempts = attempts + 1, lease_id = _lease
   WHERE event_id = _event_id;

  RETURN jsonb_build_object('result', 'claimed', 'lease', _lease);
END; $function$;

DROP FUNCTION IF EXISTS public.stripe_fail_event(text, text);
CREATE OR REPLACE FUNCTION public.stripe_fail_event(_event_id text, _reason text, _lease uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _n int;
BEGIN
  UPDATE public.stripe_webhook_events
     SET status = 'failed', locked_at = NULL, lease_id = NULL,
         last_error = left(coalesce(_reason,''), 300)
   WHERE event_id = _event_id
     AND status <> 'processed'
     AND (_lease IS NULL OR lease_id = _lease);
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n > 0;
END; $function$;

DROP FUNCTION IF EXISTS public.stripe_finish_event(text, text);
CREATE OR REPLACE FUNCTION public.stripe_finish_event(_event_id text, _reason text DEFAULT NULL, _lease uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _n int;
BEGIN
  UPDATE public.stripe_webhook_events
     SET status = 'processed', locked_at = NULL, lease_id = NULL,
         last_error = left(coalesce(_reason,''), 300)
   WHERE event_id = _event_id
     AND status <> 'processed'
     AND (_lease IS NULL OR lease_id = _lease);
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n > 0;
END; $function$;

CREATE OR REPLACE FUNCTION public.stripe_apply_payment(_event_id text, _session_id text, _order_id uuid, _unit_id uuid, _amount numeric, _currency text, _lease uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _order public.orders;
  _inserted boolean := false;
  _existing_event text;
BEGIN
  SELECT * INTO _order FROM public.orders
   WHERE id = _order_id AND unit_id = _unit_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;

  -- Sessão já liquidada por outro evento: encerra como duplicado, sem cobrar de novo
  SELECT event_id INTO _existing_event FROM public.stripe_webhook_events
   WHERE session_id = _session_id AND event_id <> _event_id AND status = 'processed'
   LIMIT 1;

  IF _existing_event IS NOT NULL THEN
    UPDATE public.stripe_webhook_events
       SET status = 'processed', locked_at = NULL, lease_id = NULL,
           order_id = _order_id, unit_id = _unit_id, last_error = 'duplicate_session'
     WHERE event_id = _event_id
       AND status <> 'processed'
       AND (_lease IS NULL OR lease_id = _lease);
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
     WHERE event_id = _event_id
       AND status <> 'processed'
       AND (_lease IS NULL OR lease_id = _lease);
  EXCEPTION WHEN unique_violation THEN
    UPDATE public.stripe_webhook_events
       SET status = 'processed', locked_at = NULL, lease_id = NULL,
           order_id = _order_id, unit_id = _unit_id, last_error = 'duplicate_session'
     WHERE event_id = _event_id AND status <> 'processed';
    RETURN jsonb_build_object('ok', true, 'payment_inserted', false, 'duplicate_session', true);
  END;

  RETURN jsonb_build_object('ok', true, 'payment_inserted', _inserted, 'duplicate_session', false);
END; $function$;

REVOKE ALL ON FUNCTION public.stripe_claim_event(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stripe_fail_event(text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stripe_finish_event(text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stripe_apply_payment(text, text, uuid, uuid, numeric, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_claim_event(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.stripe_fail_event(text, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.stripe_finish_event(text, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.stripe_apply_payment(text, text, uuid, uuid, numeric, text, uuid) TO service_role;