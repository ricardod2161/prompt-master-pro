CREATE OR REPLACE FUNCTION public.qa_cleanup_run(_run_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _qa_unit uuid := 'ed3783ad-826a-46c2-a9a9-87d6e7fcd809';
  _tag text;
  _orders int := 0;
  _payments int := 0;
  _sessions int := 0;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF NOT public.is_developer(_uid) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _run_id IS NULL OR length(btrim(_run_id)) < 8 THEN RAISE EXCEPTION 'RUN_ID_REQUIRED'; END IF;
  _tag := 'QA_RUN:' || _run_id;

  CREATE TEMP TABLE _qa_orders ON COMMIT DROP AS
    SELECT id, session_id FROM public.orders
     WHERE unit_id = _qa_unit AND notes = _tag;

  CREATE TEMP TABLE _qa_payments ON COMMIT DROP AS
    SELECT id, session_id FROM public.bill_payments
     WHERE unit_id = _qa_unit AND customer_name = _tag;

  DELETE FROM public.notification_outbox
   WHERE payment_id IN (SELECT id FROM _qa_payments);

  DELETE FROM public.bill_payments WHERE id IN (SELECT id FROM _qa_payments);
  GET DIAGNOSTICS _payments = ROW_COUNT;

  DELETE FROM public.order_items WHERE order_id IN (SELECT id FROM _qa_orders);
  DELETE FROM public.order_payments WHERE order_id IN (SELECT id FROM _qa_orders);
  DELETE FROM public.orders WHERE id IN (SELECT id FROM _qa_orders);
  GET DIAGNOSTICS _orders = ROW_COUNT;

  -- Libera as mesas antes de apagar sessões vazias desta execução.
  UPDATE public.table_sessions s
     SET status = 'closed', closed_at = coalesce(closed_at, now()), closed_by = _uid
   WHERE s.unit_id = _qa_unit
     AND s.status = 'open'
     AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.session_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM public.bill_payments p WHERE p.session_id = s.id);
  GET DIAGNOSTICS _sessions = ROW_COUNT;

  UPDATE public.tables t SET status = 'free'
   WHERE t.unit_id = _qa_unit
     AND t.status <> 'free'
     AND NOT EXISTS (SELECT 1 FROM public.table_sessions s
                      WHERE s.table_id = t.id AND s.status = 'open');

  RETURN jsonb_build_object('ok', true, 'orders_removed', _orders,
                            'payments_removed', _payments, 'sessions_closed', _sessions);
END; $$;

REVOKE ALL ON FUNCTION public.qa_cleanup_run(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qa_cleanup_run(text) TO authenticated;