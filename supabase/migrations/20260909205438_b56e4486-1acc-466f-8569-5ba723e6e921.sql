
-- ============ 1G · BACKUP PRIVADO ============
CREATE SCHEMA IF NOT EXISTS backup_1g;
REVOKE ALL ON SCHEMA backup_1g FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('backup_1g.tables_snapshot') IS NULL THEN
    CREATE TABLE backup_1g.tables_snapshot AS SELECT * FROM public.tables;
    CREATE TABLE backup_1g.table_sessions_snapshot AS SELECT * FROM public.table_sessions;
    CREATE TABLE backup_1g.orders_snapshot AS SELECT * FROM public.orders;
    CREATE TABLE backup_1g.bill_payments_snapshot AS SELECT * FROM public.bill_payments;
  END IF;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA backup_1g FROM PUBLIC, anon, authenticated;

-- ============ 1G · INTEGRIDADE DE PEDIDOS ============
CREATE OR REPLACE FUNCTION public.enforce_order_session_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _s public.table_sessions;
  _link_changed boolean;
BEGIN
  IF NEW.table_id IS NULL THEN
    RETURN NEW;
  END IF;

  _link_changed := TG_OP <> 'UPDATE'
    OR NEW.session_id IS DISTINCT FROM OLD.session_id
    OR NEW.table_id   IS DISTINCT FROM OLD.table_id
    OR NEW.unit_id    IS DISTINCT FROM OLD.unit_id;

  IF NEW.session_id IS NULL THEN
    RAISE EXCEPTION 'SESSION_REQUIRED';
  END IF;

  SELECT * INTO _s FROM public.table_sessions WHERE id = NEW.session_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SESSION_NOT_FOUND'; END IF;
  IF _s.table_id <> NEW.table_id THEN RAISE EXCEPTION 'SESSION_TABLE_MISMATCH'; END IF;
  IF _s.unit_id  <> NEW.unit_id  THEN RAISE EXCEPTION 'SESSION_UNIT_MISMATCH'; END IF;

  -- Sessão fechada só aceita atualizações que não mexem no vínculo
  -- (ex.: conclusão/cancelamento transacional dos pedidos).
  IF _link_changed AND _s.status <> 'open' THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  RETURN NEW;
END; $function$;

-- ============ 1G · INTEGRIDADE DE PAGAMENTOS ============
CREATE OR REPLACE FUNCTION public.enforce_bill_payment_session_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _s public.table_sessions;
  _link_changed boolean;
BEGIN
  IF NEW.session_id IS NULL THEN RETURN NEW; END IF;

  _link_changed := TG_OP <> 'UPDATE'
    OR NEW.session_id IS DISTINCT FROM OLD.session_id
    OR NEW.table_id   IS DISTINCT FROM OLD.table_id
    OR NEW.unit_id    IS DISTINCT FROM OLD.unit_id;

  SELECT * INTO _s FROM public.table_sessions WHERE id = NEW.session_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SESSION_NOT_FOUND'; END IF;
  IF _s.table_id <> NEW.table_id THEN RAISE EXCEPTION 'SESSION_TABLE_MISMATCH'; END IF;
  IF _s.unit_id  <> NEW.unit_id  THEN RAISE EXCEPTION 'SESSION_UNIT_MISMATCH'; END IF;

  IF _link_changed AND _s.status <> 'open' THEN
    RAISE EXCEPTION 'SESSION_CLOSED';
  END IF;

  RETURN NEW;
END; $function$;

-- Gatilhos garantidos (idempotente)
DROP TRIGGER IF EXISTS trg_orders_session_integrity ON public.orders;
CREATE TRIGGER trg_orders_session_integrity
  BEFORE INSERT OR UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.enforce_order_session_integrity();

DROP TRIGGER IF EXISTS trg_bill_payments_session_integrity ON public.bill_payments;
CREATE TRIGGER trg_bill_payments_session_integrity
  BEFORE INSERT OR UPDATE ON public.bill_payments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_bill_payment_session_integrity();

-- Funções usadas somente como gatilho não são chamáveis por ninguém
REVOKE ALL ON FUNCTION public.enforce_order_session_integrity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_bill_payment_session_integrity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_outbox_session_integrity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_table_release_guard() FROM PUBLIC, anon, authenticated;

-- ============ 1G · NORMALIZAÇÃO SEGURA ============
-- Mesa ocupada sem sessão aberta e sem NENHUM movimento -> liberar com auditoria.
-- Nada é apagado nem fundido; casos ambíguos ficam registrados para revisão.
DO $$
DECLARE
  _r record;
BEGIN
  FOR _r IN
    SELECT t.id, t.unit_id, t.number
      FROM public.tables t
     WHERE t.status <> 'free'
       AND NOT EXISTS (SELECT 1 FROM public.table_sessions s WHERE s.table_id = t.id AND s.status = 'open')
       AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.table_id = t.id
                        AND o.status IN ('pending','preparing','ready','delivered'))
       AND NOT EXISTS (SELECT 1 FROM public.bill_payments p WHERE p.table_id = t.id AND p.status = 'pending')
  LOOP
    UPDATE public.tables SET status = 'free' WHERE id = _r.id;
    INSERT INTO public.admin_logs (action, category, unit_id, severity, description, metadata)
    VALUES ('Normalização 1G: mesa ocupada sem conta', 'tables', _r.unit_id, 'info',
            'Mesa sem sessão aberta, sem pedidos ativos e sem pagamentos pendentes foi normalizada para livre.',
            jsonb_build_object('table_id', _r.id, 'table_number', _r.number));
  END LOOP;

  -- Casos ambíguos: registrar para revisão administrativa, sem alterar dados.
  FOR _r IN
    SELECT t.id, t.unit_id, t.number
      FROM public.tables t
     WHERE t.status <> 'free'
       AND NOT EXISTS (SELECT 1 FROM public.table_sessions s WHERE s.table_id = t.id AND s.status = 'open')
  LOOP
    INSERT INTO public.admin_logs (action, category, unit_id, severity, description, metadata)
    VALUES ('Revisão 1G: mesa ocupada sem conta com movimentos', 'tables', _r.unit_id, 'warning',
            'Necessária revisão administrativa: mesa ocupada sem sessão aberta porém com pedidos ou pagamentos.',
            jsonb_build_object('table_id', _r.id, 'table_number', _r.number));
  END LOOP;
END $$;

-- ============ 1G · LIMPEZA QA RESTRITA AO run_id ============
CREATE OR REPLACE FUNCTION public.qa_cleanup_run(_run_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _qa_unit uuid;
  _tag text;
  _orders int := 0;
  _payments int := 0;
  _sessions int := 0;
  _tables int := 0;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF NOT public.is_developer(_uid) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _run_id IS NULL OR length(btrim(_run_id)) < 8 THEN RAISE EXCEPTION 'RUN_ID_REQUIRED'; END IF;

  SELECT id INTO _qa_unit FROM public.units WHERE name = 'ZZ_SECURITY_TEST_UNIT' LIMIT 1;
  IF _qa_unit IS NULL THEN RAISE EXCEPTION 'QA_UNIT_NOT_FOUND'; END IF;

  _tag := 'QA_RUN:' || _run_id;

  CREATE TEMP TABLE _qa_orders ON COMMIT DROP AS
    SELECT id, session_id FROM public.orders
     WHERE unit_id = _qa_unit AND (notes = _tag OR customer_name = _tag);

  CREATE TEMP TABLE _qa_payments ON COMMIT DROP AS
    SELECT id, session_id FROM public.bill_payments
     WHERE unit_id = _qa_unit AND customer_name = _tag;

  -- Sessões tocadas EXCLUSIVAMENTE por esta execução
  CREATE TEMP TABLE _qa_sessions ON COMMIT DROP AS
    SELECT DISTINCT sid FROM (
      SELECT session_id AS sid FROM _qa_orders
      UNION SELECT session_id FROM _qa_payments
    ) x WHERE sid IS NOT NULL;

  DELETE FROM public.notification_outbox
   WHERE payment_id IN (SELECT id FROM _qa_payments);

  DELETE FROM public.bill_payments WHERE id IN (SELECT id FROM _qa_payments);
  GET DIAGNOSTICS _payments = ROW_COUNT;

  DELETE FROM public.order_items WHERE order_id IN (SELECT id FROM _qa_orders);
  DELETE FROM public.order_payments WHERE order_id IN (SELECT id FROM _qa_orders);
  DELETE FROM public.orders WHERE id IN (SELECT id FROM _qa_orders);
  GET DIAGNOSTICS _orders = ROW_COUNT;

  -- Fecha SOMENTE as sessões desta execução, e apenas se ficaram vazias
  UPDATE public.table_sessions s
     SET status = 'closed', closed_at = coalesce(closed_at, now()), closed_by = _uid
   WHERE s.unit_id = _qa_unit
     AND s.status = 'open'
     AND s.id IN (SELECT sid FROM _qa_sessions)
     AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.session_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM public.bill_payments p WHERE p.session_id = s.id);
  GET DIAGNOSTICS _sessions = ROW_COUNT;

  -- Libera SOMENTE as mesas dessas sessões, se não sobrou sessão aberta
  UPDATE public.tables t SET status = 'free'
   WHERE t.unit_id = _qa_unit
     AND t.status <> 'free'
     AND t.id IN (SELECT table_id FROM public.table_sessions WHERE id IN (SELECT sid FROM _qa_sessions))
     AND NOT EXISTS (SELECT 1 FROM public.table_sessions s
                      WHERE s.table_id = t.id AND s.status = 'open');
  GET DIAGNOSTICS _tables = ROW_COUNT;

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, metadata)
  VALUES ('Limpeza QA executada', 'qa', _uid, _qa_unit, 'info',
          jsonb_build_object('run_id', _run_id, 'orders_removed', _orders,
                             'payments_removed', _payments, 'sessions_closed', _sessions,
                             'tables_released', _tables));

  RETURN jsonb_build_object('ok', true, 'orders_removed', _orders,
                            'payments_removed', _payments, 'sessions_closed', _sessions,
                            'tables_released', _tables);
END; $function$;

REVOKE ALL ON FUNCTION public.qa_cleanup_run(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qa_cleanup_run(text) TO authenticated;
