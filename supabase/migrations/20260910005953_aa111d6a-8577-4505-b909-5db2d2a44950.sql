
-- ============ 1H · BACKUP PRIVADO ============
CREATE SCHEMA IF NOT EXISTS backup_1h;
REVOKE ALL ON SCHEMA backup_1h FROM PUBLIC, anon, authenticated;

DROP TABLE IF EXISTS backup_1h.tables_snapshot;
DROP TABLE IF EXISTS backup_1h.table_sessions_snapshot;
DROP TABLE IF EXISTS backup_1h.orders_snapshot;
DROP TABLE IF EXISTS backup_1h.bill_payments_snapshot;

CREATE TABLE backup_1h.tables_snapshot AS SELECT * FROM public.tables;
CREATE TABLE backup_1h.table_sessions_snapshot AS SELECT * FROM public.table_sessions;
CREATE TABLE backup_1h.orders_snapshot AS SELECT * FROM public.orders;
CREATE TABLE backup_1h.bill_payments_snapshot AS SELECT * FROM public.bill_payments;

REVOKE ALL ON ALL TABLES IN SCHEMA backup_1h FROM PUBLIC, anon, authenticated;

-- ============ 1H · NORMALIZAÇÃO: MESA LIVRE COM SESSÃO ABERTA ============
CREATE OR REPLACE FUNCTION public.normalize_free_tables_with_open_session()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r RECORD;
  v_open_count int;
  v_active_orders int;
  v_pending_payments int;
  v_orders_total numeric;
  v_paid_total numeric;
  v_marked_occupied int := 0;
  v_closed_settled int := 0;
  v_closed_empty int := 0;
  v_critical int := 0;
BEGIN
  FOR r IN
    SELECT t.id AS table_id, t.unit_id, t.number
    FROM public.tables t
    WHERE t.status = 'free'
      AND EXISTS (SELECT 1 FROM public.table_sessions s
                  WHERE s.table_id = t.id AND s.status = 'open')
    ORDER BY t.id
  LOOP
    -- bloqueia a linha da mesa antes da análise
    PERFORM 1 FROM public.tables t WHERE t.id = r.table_id FOR UPDATE;
    CONTINUE WHEN NOT EXISTS (
      SELECT 1 FROM public.table_sessions s
      WHERE s.table_id = r.table_id AND s.status = 'open'
    );
    SELECT count(*) INTO v_open_count
    FROM public.table_sessions s
    WHERE s.table_id = r.table_id AND s.status = 'open'
    FOR UPDATE;

    IF v_open_count > 1 THEN
      v_critical := v_critical + 1;
      PERFORM public.create_admin_log(
        'table_session_duplicate_open', 'tables',
        'Duas ou mais contas abertas na mesma mesa: normalização interrompida para revisão administrativa.',
        jsonb_build_object('table_id', r.table_id, 'open_sessions', v_open_count, 'migration', '1H'),
        NULL, r.unit_id, 'critical'
      );
      CONTINUE;
    END IF;

    SELECT count(*), COALESCE(sum(o.total_price), 0)
      INTO v_active_orders, v_orders_total
    FROM public.orders o
    JOIN public.table_sessions s ON s.id = o.session_id
    WHERE s.table_id = r.table_id AND s.status = 'open'
      AND o.status NOT IN ('cancelled', 'completed');

    SELECT count(*) FILTER (WHERE p.status = 'pending'),
           COALESCE(sum(p.amount) FILTER (WHERE p.status = 'confirmed'), 0)
      INTO v_pending_payments, v_paid_total
    FROM public.bill_payments p
    JOIN public.table_sessions s ON s.id = p.session_id
    WHERE s.table_id = r.table_id AND s.status = 'open';

    IF v_active_orders > 0 OR v_pending_payments > 0 OR (v_orders_total - v_paid_total) > 0.001 THEN
      UPDATE public.tables SET status = 'occupied', updated_at = now() WHERE id = r.table_id;
      v_marked_occupied := v_marked_occupied + 1;
      PERFORM public.create_admin_log(
        'table_normalized_occupied', 'tables',
        'Mesa livre com conta aberta e movimentação: marcada como ocupada de forma conservadora.',
        jsonb_build_object('table_id', r.table_id, 'active_orders', v_active_orders,
                           'pending_payments', v_pending_payments,
                           'balance', round(v_orders_total - v_paid_total, 2), 'migration', '1H'),
        NULL, r.unit_id, 'warning'
      );
    ELSIF v_orders_total > 0 THEN
      UPDATE public.table_sessions
      SET status = 'closed', closed_at = now(), updated_at = now()
      WHERE table_id = r.table_id AND status = 'open';
      v_closed_settled := v_closed_settled + 1;
      PERFORM public.create_admin_log(
        'table_session_closed_settled', 'tables',
        'Conta quitada e sem pendências: encerrada durante a normalização.',
        jsonb_build_object('table_id', r.table_id, 'orders_total', round(v_orders_total, 2), 'migration', '1H'),
        NULL, r.unit_id, 'info'
      );
    ELSE
      UPDATE public.table_sessions
      SET status = 'closed', closed_at = now(), updated_at = now()
      WHERE table_id = r.table_id AND status = 'open';
      v_closed_empty := v_closed_empty + 1;
      PERFORM public.create_admin_log(
        'table_session_closed_empty', 'tables',
        'Conta aberta sem nenhum movimento: encerrada durante a normalização.',
        jsonb_build_object('table_id', r.table_id, 'migration', '1H'),
        NULL, r.unit_id, 'info'
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'marked_occupied', v_marked_occupied,
    'closed_settled', v_closed_settled,
    'closed_empty', v_closed_empty,
    'critical_duplicates', v_critical,
    'remaining_free_with_open', (
      SELECT count(*) FROM public.tables t
      JOIN public.table_sessions s ON s.table_id = t.id AND s.status = 'open'
      WHERE t.status = 'free'
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.normalize_free_tables_with_open_session() FROM PUBLIC, anon, authenticated;

-- executa a normalização uma vez nesta migração
DO $$
DECLARE res jsonb;
BEGIN
  res := public.normalize_free_tables_with_open_session();
  RAISE NOTICE '1H normalization: %', res;
END;
$$;

-- ============ 1H · AUDITORIA DE INCONSISTÊNCIAS HISTÓRICAS ============
CREATE OR REPLACE FUNCTION public.audit_table_session_integrity()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE res jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_developer(auth.uid()) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT jsonb_build_object(
    'orders_session_other_table', (SELECT COALESCE(jsonb_agg(o.id), '[]'::jsonb) FROM public.orders o
        JOIN public.table_sessions s ON s.id = o.session_id WHERE s.table_id IS DISTINCT FROM o.table_id),
    'orders_session_other_unit', (SELECT COALESCE(jsonb_agg(o.id), '[]'::jsonb) FROM public.orders o
        JOIN public.table_sessions s ON s.id = o.session_id WHERE s.unit_id IS DISTINCT FROM o.unit_id),
    'payments_session_other_table', (SELECT COALESCE(jsonb_agg(p.id), '[]'::jsonb) FROM public.bill_payments p
        JOIN public.table_sessions s ON s.id = p.session_id WHERE s.table_id IS DISTINCT FROM p.table_id),
    'payments_session_other_unit', (SELECT COALESCE(jsonb_agg(p.id), '[]'::jsonb) FROM public.bill_payments p
        JOIN public.table_sessions s ON s.id = p.session_id WHERE s.unit_id IS DISTINCT FROM p.unit_id),
    'duplicated_open_sessions', (SELECT COALESCE(jsonb_agg(x.table_id), '[]'::jsonb) FROM (
        SELECT table_id FROM public.table_sessions WHERE status='open' GROUP BY table_id HAVING count(*)>1) x),
    'occupied_without_session', (SELECT COALESCE(jsonb_agg(t.id), '[]'::jsonb) FROM public.tables t
        WHERE t.status <> 'free' AND NOT EXISTS (
          SELECT 1 FROM public.table_sessions s WHERE s.table_id=t.id AND s.status='open')),
    'free_with_open_session', (SELECT COALESCE(jsonb_agg(t.id), '[]'::jsonb) FROM public.tables t
        JOIN public.table_sessions s ON s.table_id=t.id AND s.status='open' WHERE t.status='free')
  ) INTO res;

  RETURN res;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_table_session_integrity() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_table_session_integrity() TO authenticated;
