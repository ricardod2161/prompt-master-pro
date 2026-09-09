-- =====================================================================
-- CORREÇÃO 1F — Encerramento seguro da sessão da mesa
-- =====================================================================

-- 1) BACKUP PRIVADO ---------------------------------------------------
CREATE SCHEMA IF NOT EXISTS backup_1f;
REVOKE ALL ON SCHEMA backup_1f FROM PUBLIC;
REVOKE ALL ON SCHEMA backup_1f FROM anon, authenticated;

DO $$
BEGIN
  IF to_regclass('backup_1f.tables_pre') IS NULL THEN
    EXECUTE 'CREATE TABLE backup_1f.tables_pre AS SELECT * FROM public.tables';
  END IF;
  IF to_regclass('backup_1f.table_sessions_pre') IS NULL THEN
    EXECUTE 'CREATE TABLE backup_1f.table_sessions_pre AS SELECT * FROM public.table_sessions';
  END IF;
  IF to_regclass('backup_1f.orders_pre') IS NULL THEN
    EXECUTE 'CREATE TABLE backup_1f.orders_pre AS SELECT * FROM public.orders';
  END IF;
  IF to_regclass('backup_1f.bill_payments_pre') IS NULL THEN
    EXECUTE 'CREATE TABLE backup_1f.bill_payments_pre AS SELECT * FROM public.bill_payments';
  END IF;
  IF to_regclass('backup_1f.notification_outbox_pre') IS NULL THEN
    EXECUTE 'CREATE TABLE backup_1f.notification_outbox_pre AS SELECT * FROM public.notification_outbox';
  END IF;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA backup_1f FROM PUBLIC, anon, authenticated;

-- 2) SESSÕES HISTÓRICAS NÃO IDENTIFICÁVEIS ----------------------------
ALTER TABLE public.table_sessions
  ADD COLUMN IF NOT EXISTS is_legacy_unscoped boolean NOT NULL DEFAULT false;

-- Sessões criadas pelo backfill 1E que agregaram pagamentos legados
-- (não há prova de que pertençam à mesma ocupação).
UPDATE public.table_sessions s
   SET is_legacy_unscoped = true
 WHERE s.is_legacy_unscoped = false
   AND EXISTS (SELECT 1 FROM public.bill_payments p
                WHERE p.session_id = s.id AND p.is_legacy = true);

-- 3) NORMALIZAÇÃO DE ESTADO ANTES DAS TRAVAS --------------------------
-- Mesa livre com sessão aberta: ocupa se houver pedidos ativos, senão fecha a sessão.
UPDATE public.tables t
   SET status = 'occupied'
 WHERE t.status = 'free'
   AND EXISTS (SELECT 1 FROM public.table_sessions s
                WHERE s.table_id = t.id AND s.status = 'open')
   AND EXISTS (SELECT 1 FROM public.orders o
                WHERE o.table_id = t.id
                  AND o.status IN ('pending','preparing','ready','delivered'));

UPDATE public.table_sessions s
   SET status = 'closed', closed_at = now()
 WHERE s.status = 'open'
   AND EXISTS (SELECT 1 FROM public.tables t WHERE t.id = s.table_id AND t.status = 'free')
   AND NOT EXISTS (SELECT 1 FROM public.orders o
                    WHERE o.session_id = s.id
                      AND o.status IN ('pending','preparing','ready','delivered'))
   AND NOT EXISTS (SELECT 1 FROM public.bill_payments p
                    WHERE p.session_id = s.id AND p.status = 'pending');

-- 4) INVARIANTE: mesa livre nunca tem sessão aberta -------------------
CREATE OR REPLACE FUNCTION public.enforce_table_release_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'free' AND EXISTS (
      SELECT 1 FROM public.table_sessions s
       WHERE s.table_id = NEW.id AND s.status = 'open'
  ) THEN
    RAISE EXCEPTION 'OPEN_BILL';
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_tables_release_guard ON public.tables;
CREATE TRIGGER trg_tables_release_guard
BEFORE UPDATE OF status ON public.tables
FOR EACH ROW EXECUTE FUNCTION public.enforce_table_release_guard();

-- 5) INTEGRIDADE DE VÍNCULO PEDIDO / SESSÃO ---------------------------
CREATE OR REPLACE FUNCTION public.enforce_order_session_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _s public.table_sessions;
BEGIN
  IF NEW.table_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.session_id IS NOT DISTINCT FROM OLD.session_id
     AND NEW.table_id IS NOT DISTINCT FROM OLD.table_id THEN
    RETURN NEW;
  END IF;

  IF NEW.session_id IS NULL THEN
    RAISE EXCEPTION 'SESSION_REQUIRED';
  END IF;

  SELECT * INTO _s FROM public.table_sessions WHERE id = NEW.session_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SESSION_NOT_FOUND'; END IF;
  IF _s.table_id <> NEW.table_id THEN RAISE EXCEPTION 'SESSION_TABLE_MISMATCH'; END IF;
  IF _s.unit_id <> NEW.unit_id THEN RAISE EXCEPTION 'SESSION_UNIT_MISMATCH'; END IF;
  IF _s.status <> 'open' THEN RAISE EXCEPTION 'SESSION_CLOSED'; END IF;

  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_orders_session_integrity ON public.orders;
CREATE TRIGGER trg_orders_session_integrity
BEFORE INSERT OR UPDATE ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.enforce_order_session_integrity();

CREATE OR REPLACE FUNCTION public.enforce_bill_payment_session_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _s public.table_sessions;
BEGIN
  IF NEW.session_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO _s FROM public.table_sessions WHERE id = NEW.session_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SESSION_NOT_FOUND'; END IF;
  IF _s.table_id <> NEW.table_id THEN RAISE EXCEPTION 'SESSION_TABLE_MISMATCH'; END IF;
  IF _s.unit_id <> NEW.unit_id THEN RAISE EXCEPTION 'SESSION_UNIT_MISMATCH'; END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_bill_payments_session_integrity ON public.bill_payments;
CREATE TRIGGER trg_bill_payments_session_integrity
BEFORE INSERT OR UPDATE ON public.bill_payments
FOR EACH ROW EXECUTE FUNCTION public.enforce_bill_payment_session_integrity();

CREATE OR REPLACE FUNCTION public.enforce_outbox_session_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _psid uuid;
BEGIN
  IF NEW.payment_id IS NULL THEN RETURN NEW; END IF;
  SELECT session_id INTO _psid FROM public.bill_payments WHERE id = NEW.payment_id;
  IF NEW.session_id IS DISTINCT FROM _psid THEN
    RAISE EXCEPTION 'OUTBOX_SESSION_MISMATCH';
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_outbox_session_integrity ON public.notification_outbox;
CREATE TRIGGER trg_outbox_session_integrity
BEFORE INSERT OR UPDATE ON public.notification_outbox
FOR EACH ROW EXECUTE FUNCTION public.enforce_outbox_session_integrity();

-- 6) ABERTURA DE SESSÃO OCUPA A MESA ----------------------------------
CREATE OR REPLACE FUNCTION public.get_or_open_table_session(_table_id uuid, _opened_by uuid DEFAULT NULL::uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _t public.tables;
  _sid uuid;
BEGIN
  SELECT * INTO _t FROM public.tables WHERE id = _table_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TABLE_NOT_FOUND'; END IF;

  SELECT id INTO _sid FROM public.table_sessions
   WHERE table_id = _table_id AND status = 'open' LIMIT 1;

  IF _sid IS NULL THEN
    INSERT INTO public.table_sessions (unit_id, table_id, status, opened_by)
    VALUES (_t.unit_id, _table_id, 'open', _opened_by)
    RETURNING id INTO _sid;
  END IF;

  IF _t.status = 'free' THEN
    UPDATE public.tables SET status = 'occupied' WHERE id = _table_id;
  END IF;

  RETURN _sid;
END; $$;

-- 7) LIBERAÇÃO TRANSACIONAL DA MESA -----------------------------------
CREATE OR REPLACE FUNCTION public.release_table(_table_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _t public.tables;
  _sid uuid;
  _active int := 0;
  _pending int := 0;
  _total numeric := 0;
  _paid numeric := 0;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;

  SELECT * INTO _t FROM public.tables WHERE id = _table_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TABLE_NOT_FOUND'; END IF;
  IF NOT public.has_unit_access(_uid, _t.unit_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;

  SELECT id INTO _sid FROM public.table_sessions
   WHERE table_id = _table_id AND status = 'open' FOR UPDATE;

  IF _sid IS NOT NULL THEN
    SELECT count(*), coalesce(sum(total_price),0) INTO _active, _total
      FROM public.orders
     WHERE session_id = _sid AND status IN ('pending','preparing','ready','delivered');

    SELECT count(*) INTO _pending
      FROM public.bill_payments
     WHERE session_id = _sid AND status = 'pending';

    SELECT coalesce(sum(amount),0) INTO _paid
      FROM public.bill_payments
     WHERE session_id = _sid AND status = 'confirmed';

    IF _active > 0 OR _pending > 0 OR (_total - _paid) > 0.009 THEN
      RAISE EXCEPTION 'OPEN_BILL';
    END IF;

    UPDATE public.table_sessions
       SET status = 'closed', closed_at = now(), closed_by = _uid
     WHERE id = _sid;
  END IF;

  UPDATE public.tables SET status = 'free' WHERE id = _table_id;

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, metadata)
  VALUES ('Mesa liberada', 'tables', _uid, _t.unit_id, 'info',
          jsonb_build_object('table_id', _table_id, 'session_id', _sid));

  RETURN jsonb_build_object('ok', true, 'table_id', _table_id, 'session_closed', _sid);
END; $$;

REVOKE ALL ON FUNCTION public.release_table(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_table(uuid) TO authenticated;

-- 8) MUDANÇA DE STATUS (não-livre) SERVER-SIDE ------------------------
CREATE OR REPLACE FUNCTION public.set_table_status(_table_id uuid, _status table_status)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _t public.tables;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  SELECT * INTO _t FROM public.tables WHERE id = _table_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TABLE_NOT_FOUND'; END IF;
  IF NOT public.has_unit_access(_uid, _t.unit_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;

  IF _status = 'free' THEN
    RETURN public.release_table(_table_id);
  END IF;

  UPDATE public.tables SET status = _status WHERE id = _table_id;
  RETURN jsonb_build_object('ok', true, 'status', _status);
END; $$;

REVOKE ALL ON FUNCTION public.set_table_status(uuid, table_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_table_status(uuid, table_status) TO authenticated;

-- 9) CANCELAMENTO ADMINISTRATIVO TOTAL --------------------------------
CREATE OR REPLACE FUNCTION public.force_close_table_session(_table_id uuid, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _t public.tables;
  _sid uuid;
  _cancelled_orders int := 0;
  _cancelled_payments int := 0;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF _reason IS NULL OR length(btrim(_reason)) < 5 THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;

  SELECT * INTO _t FROM public.tables WHERE id = _table_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TABLE_NOT_FOUND'; END IF;
  IF NOT public.has_unit_access(_uid, _t.unit_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF NOT (public.has_role(_uid,'admin') OR public.has_role(_uid,'manager') OR public.is_developer(_uid)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT id INTO _sid FROM public.table_sessions
   WHERE table_id = _table_id AND status = 'open' FOR UPDATE;

  IF _sid IS NOT NULL THEN
    UPDATE public.orders SET status = 'cancelled'
     WHERE session_id = _sid AND status IN ('pending','preparing','ready','delivered');
    GET DIAGNOSTICS _cancelled_orders = ROW_COUNT;

    UPDATE public.bill_payments SET status = 'cancelled', confirmed_by = _uid, confirmed_at = now()
     WHERE session_id = _sid AND status = 'pending';
    GET DIAGNOSTICS _cancelled_payments = ROW_COUNT;

    UPDATE public.table_sessions
       SET status = 'closed', closed_at = now(), closed_by = _uid
     WHERE id = _sid;
  END IF;

  UPDATE public.tables SET status = 'free' WHERE id = _table_id;

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, description, metadata)
  VALUES ('Conta da mesa cancelada administrativamente', 'tables', _uid, _t.unit_id, 'warning', _reason,
          jsonb_build_object('table_id', _table_id, 'session_id', _sid,
                             'cancelled_orders', _cancelled_orders,
                             'cancelled_payments', _cancelled_payments));

  RETURN jsonb_build_object('ok', true, 'session_id', _sid,
                            'cancelled_orders', _cancelled_orders,
                            'cancelled_payments', _cancelled_payments);
END; $$;

REVOKE ALL ON FUNCTION public.force_close_table_session(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.force_close_table_session(uuid, text) TO authenticated;
