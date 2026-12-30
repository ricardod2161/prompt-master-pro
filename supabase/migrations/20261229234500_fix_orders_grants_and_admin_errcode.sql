-- 1. Restore legitimate authenticated DML grants on orders, order_items, order_payments (RLS enforces unit isolation; anon remains revoked)
GRANT INSERT, UPDATE, DELETE ON public.orders TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.order_items TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.order_payments TO authenticated;

-- 2. Lock down internal audit_table_session_integrity() to service_role only
REVOKE ALL ON FUNCTION public.audit_table_session_integrity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_table_session_integrity() TO service_role;

-- 3. Return SQLSTATE 42501 (HTTP 403) on FORBIDDEN in force_close_table_session, qa_cleanup_run, qa_reset_rate_limits
CREATE OR REPLACE FUNCTION public.force_close_table_session(_table_id uuid, _reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _t public.tables;
  _sid uuid;
  _cancelled_orders int := 0;
  _cancelled_payments int := 0;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF _reason IS NULL OR length(btrim(_reason)) < 5 THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;
  SELECT * INTO _t FROM public.tables WHERE id = _table_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TABLE_NOT_FOUND'; END IF;
  IF NOT public.has_unit_access(_uid, _t.unit_id) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF NOT (public.has_role(_uid,'admin') OR public.has_role(_uid,'manager') OR public.is_developer(_uid)) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT id INTO _sid FROM public.table_sessions WHERE table_id = _table_id AND status = 'open' FOR UPDATE;
  IF _sid IS NOT NULL THEN
    UPDATE public.orders SET status = 'cancelled' WHERE session_id = _sid AND status IN ('pending','preparing','ready','delivered');
    GET DIAGNOSTICS _cancelled_orders = ROW_COUNT;
    UPDATE public.bill_payments SET status = 'cancelled', confirmed_by = _uid, confirmed_at = now() WHERE session_id = _sid AND status = 'pending';
    GET DIAGNOSTICS _cancelled_payments = ROW_COUNT;
    UPDATE public.table_sessions SET status = 'closed', closed_at = now(), closed_by = _uid WHERE id = _sid;
  END IF;
  UPDATE public.tables SET status = 'free' WHERE id = _table_id;
  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, description, metadata)
  VALUES ('Conta da mesa cancelada administrativamente', 'tables', _uid, _t.unit_id, 'warning', _reason,
    jsonb_build_object('table_id', _table_id, 'session_id', _sid, 'cancelled_orders', _cancelled_orders, 'cancelled_payments', _cancelled_payments));
  RETURN jsonb_build_object('ok', true, 'session_id', _sid, 'cancelled_orders', _cancelled_orders, 'cancelled_payments', _cancelled_payments);
END;
$function$;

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
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF NOT public.is_developer(_uid) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF _run_id IS NULL OR length(btrim(_run_id)) < 8 THEN RAISE EXCEPTION 'RUN_ID_REQUIRED'; END IF;
  SELECT id INTO _qa_unit FROM public.units WHERE name = 'ZZ_SECURITY_TEST_UNIT' LIMIT 1;
  IF _qa_unit IS NULL THEN RAISE EXCEPTION 'QA_UNIT_NOT_FOUND'; END IF;
  _tag := 'QA_RUN:' || _run_id;
  CREATE TEMP TABLE _qa_orders ON COMMIT DROP AS SELECT id, session_id FROM public.orders WHERE unit_id = _qa_unit AND (notes = _tag OR customer_name = _tag);
  CREATE TEMP TABLE _qa_payments ON COMMIT DROP AS SELECT id, session_id FROM public.bill_payments WHERE unit_id = _qa_unit AND customer_name = _tag;
  CREATE TEMP TABLE _qa_sessions ON COMMIT DROP AS SELECT DISTINCT sid FROM (SELECT session_id AS sid FROM _qa_orders UNION SELECT session_id FROM _qa_payments) x WHERE sid IS NOT NULL;
  DELETE FROM public.notification_outbox WHERE payment_id IN (SELECT id FROM _qa_payments);
  DELETE FROM public.bill_payments WHERE id IN (SELECT id FROM _qa_payments);
  GET DIAGNOSTICS _payments = ROW_COUNT;
  DELETE FROM public.order_items WHERE order_id IN (SELECT id FROM _qa_orders);
  DELETE FROM public.order_payments WHERE order_id IN (SELECT id FROM _qa_orders);
  DELETE FROM public.orders WHERE id IN (SELECT id FROM _qa_orders);
  GET DIAGNOSTICS _orders = ROW_COUNT;
  UPDATE public.table_sessions s SET status = 'closed', closed_at = coalesce(closed_at, now()), closed_by = _uid
  WHERE s.unit_id = _qa_unit AND s.status = 'open' AND s.id IN (SELECT sid FROM _qa_sessions)
    AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.session_id = s.id)
    AND NOT EXISTS (SELECT 1 FROM public.bill_payments p WHERE p.session_id = s.id);
  GET DIAGNOSTICS _sessions = ROW_COUNT;
  UPDATE public.tables t SET status = 'free'
  WHERE t.unit_id = _qa_unit AND t.status <> 'free'
    AND t.id IN (SELECT table_id FROM public.table_sessions WHERE id IN (SELECT sid FROM _qa_sessions))
    AND NOT EXISTS (SELECT 1 FROM public.table_sessions s WHERE s.table_id = t.id AND s.status = 'open');
  GET DIAGNOSTICS _tables = ROW_COUNT;
  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, metadata)
  VALUES ('Limpeza QA executada', 'qa', _uid, _qa_unit, 'info',
    jsonb_build_object('run_id', _run_id, 'orders_removed', _orders, 'payments_removed', _payments, 'sessions_closed', _sessions, 'tables_released', _tables));
  RETURN jsonb_build_object('ok', true, 'orders_removed', _orders, 'payments_removed', _payments, 'sessions_closed', _sessions, 'tables_released', _tables);
END;
$function$;

CREATE OR REPLACE FUNCTION public.qa_reset_rate_limits()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _qa_unit uuid;
  _deleted integer := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_developer(auth.uid()) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT id INTO _qa_unit FROM public.units WHERE name = 'ZZ_SECURITY_TEST_UNIT' LIMIT 1;
  IF _qa_unit IS NULL THEN RETURN 0; END IF;
  DELETE FROM public.public_request_log l WHERE l.key IN (SELECT t.id::text FROM public.tables t WHERE t.unit_id = _qa_unit);
  GET DIAGNOSTICS _deleted = ROW_COUNT;
  RETURN _deleted;
END;
$function$;
