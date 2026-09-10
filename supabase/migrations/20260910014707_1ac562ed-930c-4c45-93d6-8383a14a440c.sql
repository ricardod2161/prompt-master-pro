-- ============================================================
-- CORREÇÃO 1I
-- ============================================================

-- 1) BACKUP PRIVADO
CREATE SCHEMA IF NOT EXISTS backup_1i;
REVOKE ALL ON SCHEMA backup_1i FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                 WHERE n.nspname='backup_1i' AND c.relname='tables_bk') THEN
    EXECUTE 'CREATE TABLE backup_1i.tables_bk AS SELECT * FROM public.tables';
    EXECUTE 'CREATE TABLE backup_1i.table_sessions_bk AS SELECT * FROM public.table_sessions';
    EXECUTE 'CREATE TABLE backup_1i.orders_bk AS SELECT * FROM public.orders';
    EXECUTE 'CREATE TABLE backup_1i.bill_payments_bk AS SELECT * FROM public.bill_payments';
  END IF;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA backup_1i FROM PUBLIC, anon, authenticated;

-- 2) NORMALIZAÇÃO CORRIGIDA (sem FOR UPDATE em consulta agregada)
CREATE OR REPLACE FUNCTION public.normalize_free_tables_with_open_session()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  r RECORD;
  v_table_status text;
  v_open_ids uuid[];
  v_session_id uuid;
  v_orders_total_count int;
  v_orders_active_count int;
  v_orders_active_total numeric;
  v_payments_total_count int;
  v_payments_pending_count int;
  v_paid_total numeric;
  v_balance numeric;
  v_marked_occupied int := 0;
  v_closed_settled int := 0;
  v_closed_empty int := 0;
  v_critical int := 0;
  v_skipped int := 0;
BEGIN
  FOR r IN
    SELECT DISTINCT t.id AS table_id, t.unit_id
    FROM public.tables t
    WHERE t.status = 'free'
      AND EXISTS (SELECT 1 FROM public.table_sessions s
                  WHERE s.table_id = t.id AND s.status = 'open')
    ORDER BY 1
  LOOP
    -- 2.1) trava a linha da mesa (consulta NÃO agregada)
    SELECT t.status::text INTO v_table_status
      FROM public.tables t WHERE t.id = r.table_id FOR UPDATE;

    -- 2.2) trava as linhas das sessões abertas (consulta NÃO agregada)
    v_open_ids := NULL;
    PERFORM 1 FROM public.table_sessions s
      WHERE s.table_id = r.table_id AND s.status = 'open' FOR UPDATE;

    SELECT array_agg(s.id) INTO v_open_ids
      FROM public.table_sessions s
     WHERE s.table_id = r.table_id AND s.status = 'open';

    -- 2.3) reconferência pós-bloqueio (concorrência)
    IF v_table_status IS DISTINCT FROM 'free'
       OR v_open_ids IS NULL OR array_length(v_open_ids, 1) IS NULL THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    -- 2.4) duplicidade: nunca escolher nem fundir
    IF array_length(v_open_ids, 1) > 1 THEN
      v_critical := v_critical + 1;
      PERFORM public.create_admin_log(
        'table_session_duplicate_open', 'tables',
        'Duas ou mais contas abertas na mesma mesa: normalização interrompida para revisão administrativa.',
        jsonb_build_object('table_id', r.table_id, 'open_sessions', array_length(v_open_ids,1),
                           'session_ids', to_jsonb(v_open_ids), 'migration', '1I'),
        NULL, r.unit_id, 'critical');
      CONTINUE;
    END IF;

    v_session_id := v_open_ids[1];

    -- 2.5) métricas (agregações SEM FOR UPDATE)
    SELECT count(*),
           count(*) FILTER (WHERE o.status NOT IN ('cancelled','completed')),
           COALESCE(sum(o.total_price) FILTER (WHERE o.status NOT IN ('cancelled','completed')), 0)
      INTO v_orders_total_count, v_orders_active_count, v_orders_active_total
      FROM public.orders o WHERE o.session_id = v_session_id;

    SELECT count(*),
           count(*) FILTER (WHERE p.status = 'pending'),
           COALESCE(sum(p.amount) FILTER (WHERE p.status = 'confirmed'), 0)
      INTO v_payments_total_count, v_payments_pending_count, v_paid_total
      FROM public.bill_payments p WHERE p.session_id = v_session_id;

    v_balance := round(v_orders_active_total - v_paid_total, 2);

    IF v_orders_total_count = 0 AND v_payments_total_count = 0 THEN
      -- sessão realmente vazia
      UPDATE public.table_sessions
         SET status='closed', closed_at=now(), updated_at=now()
       WHERE id = v_session_id AND status='open';
      v_closed_empty := v_closed_empty + 1;
      PERFORM public.create_admin_log(
        'table_session_closed_empty', 'tables',
        'Conta aberta sem nenhum pedido ou pagamento: encerrada durante a normalização.',
        jsonb_build_object('table_id', r.table_id, 'session_id', v_session_id, 'migration', '1I'),
        NULL, r.unit_id, 'info');

    ELSIF v_orders_active_count = 0
      AND v_payments_pending_count = 0
      AND v_balance <= 0.001
      AND (v_orders_total_count > 0 OR v_payments_total_count > 0) THEN
      -- sessão quitada com histórico
      UPDATE public.table_sessions
         SET status='closed', closed_at=now(), updated_at=now()
       WHERE id = v_session_id AND status='open';
      v_closed_settled := v_closed_settled + 1;
      PERFORM public.create_admin_log(
        'table_session_closed_settled', 'tables',
        'Conta quitada e sem pendências: encerrada durante a normalização.',
        jsonb_build_object('table_id', r.table_id, 'session_id', v_session_id,
                           'orders_total', v_orders_total_count,
                           'payments_total', v_payments_total_count,
                           'paid_total', v_paid_total, 'migration', '1I'),
        NULL, r.unit_id, 'info');

    ELSE
      -- qualquer ambiguidade: mesa volta a ocupada e vai para revisão
      UPDATE public.tables SET status='occupied', updated_at=now() WHERE id = r.table_id;
      v_marked_occupied := v_marked_occupied + 1;
      PERFORM public.create_admin_log(
        'table_normalized_occupied', 'tables',
        'Mesa livre com conta aberta e movimentação: marcada como ocupada para revisão administrativa.',
        jsonb_build_object('table_id', r.table_id, 'session_id', v_session_id,
                           'orders_total', v_orders_total_count,
                           'orders_active', v_orders_active_count,
                           'orders_active_total', v_orders_active_total,
                           'payments_total', v_payments_total_count,
                           'payments_pending', v_payments_pending_count,
                           'paid_total', v_paid_total,
                           'balance', v_balance, 'migration', '1I'),
        NULL, r.unit_id, 'warning');
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'marked_occupied', v_marked_occupied,
    'closed_settled', v_closed_settled,
    'closed_empty', v_closed_empty,
    'critical_duplicates', v_critical,
    'skipped_concurrent', v_skipped,
    'remaining_free_with_open', (
      SELECT count(*) FROM public.tables t
      JOIN public.table_sessions s ON s.table_id = t.id AND s.status='open'
      WHERE t.status='free')
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.normalize_free_tables_with_open_session() FROM PUBLIC, anon, authenticated;

-- 3) PROTEÇÃO: sessão aberta implica mesa ocupada e unidade coerente
CREATE OR REPLACE FUNCTION public.enforce_open_session_table_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE t public.tables;
BEGIN
  IF NEW.status <> 'open' THEN RETURN NEW; END IF;

  SELECT * INTO t FROM public.tables WHERE id = NEW.table_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TABLE_NOT_FOUND'; END IF;
  IF t.unit_id IS DISTINCT FROM NEW.unit_id THEN RAISE EXCEPTION 'UNIT_MISMATCH'; END IF;

  IF t.status = 'free' THEN
    UPDATE public.tables
       SET status = 'occupied', occupied_at = COALESCE(occupied_at, now()), updated_at = now()
     WHERE id = t.id;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_open_session_table_state ON public.table_sessions;
CREATE TRIGGER trg_open_session_table_state
AFTER INSERT OR UPDATE OF status ON public.table_sessions
FOR EACH ROW EXECUTE FUNCTION public.enforce_open_session_table_state();

-- 4) AUDITORIA EXECUTÁVEL POR DESENVOLVEDOR
CREATE OR REPLACE FUNCTION public.audit_table_session_integrity()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := auth.uid(); res jsonb;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF NOT public.is_developer(_uid) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;

  SELECT jsonb_build_object(
    'orders_session_other_table', (SELECT count(*) FROM public.orders o
        JOIN public.table_sessions s ON s.id=o.session_id WHERE s.table_id IS DISTINCT FROM o.table_id),
    'orders_session_other_unit', (SELECT count(*) FROM public.orders o
        JOIN public.table_sessions s ON s.id=o.session_id WHERE s.unit_id IS DISTINCT FROM o.unit_id),
    'payments_session_other_table', (SELECT count(*) FROM public.bill_payments p
        JOIN public.table_sessions s ON s.id=p.session_id WHERE s.table_id IS DISTINCT FROM p.table_id),
    'payments_session_other_unit', (SELECT count(*) FROM public.bill_payments p
        JOIN public.table_sessions s ON s.id=p.session_id WHERE s.unit_id IS DISTINCT FROM p.unit_id),
    'duplicated_open_sessions', (SELECT count(*) FROM (
        SELECT table_id FROM public.table_sessions WHERE status='open'
         GROUP BY table_id HAVING count(*)>1) x),
    'occupied_without_session', (SELECT count(*) FROM public.tables t
        WHERE t.status <> 'free' AND NOT EXISTS (
          SELECT 1 FROM public.table_sessions s WHERE s.table_id=t.id AND s.status='open')),
    'free_with_open_session', (SELECT count(*) FROM public.tables t
        JOIN public.table_sessions s ON s.table_id=t.id AND s.status='open' WHERE t.status='free'),
    'free_with_open_session_ids', (SELECT COALESCE(jsonb_agg(DISTINCT t.id), '[]'::jsonb) FROM public.tables t
        JOIN public.table_sessions s ON s.table_id=t.id AND s.status='open' WHERE t.status='free')
  ) INTO res;

  INSERT INTO public.admin_logs (action, category, user_id, severity, description, metadata)
  VALUES ('Auditoria de integridade das mesas executada', 'tables', _uid, 'info', NULL, res);

  RETURN res;
END;
$function$;

REVOKE ALL ON FUNCTION public.audit_table_session_integrity() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.audit_table_session_integrity() TO authenticated;

-- 5) CONTA TEMPORÁRIA DE OPERADOR COMUM NA UNIDADE QA (somente desenvolvedor)
CREATE OR REPLACE FUNCTION public.qa_link_staff(_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _qa uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_developer(auth.uid()) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT id INTO _qa FROM public.units WHERE name='ZZ_SECURITY_TEST_UNIT' LIMIT 1;
  IF _qa IS NULL THEN RAISE EXCEPTION 'QA_UNIT_NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_units WHERE user_id=_user_id AND unit_id <> _qa) THEN
    RAISE EXCEPTION 'USER_HAS_REAL_UNITS';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=_user_id) THEN
    RAISE EXCEPTION 'USER_HAS_ROLES';
  END IF;
  INSERT INTO public.user_units (user_id, unit_id, is_default)
  VALUES (_user_id, _qa, true)
  ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'unit_id', _qa);
END;
$function$;

CREATE OR REPLACE FUNCTION public.qa_unlink_staff(_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _qa uuid; _removed int := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_developer(auth.uid()) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT id INTO _qa FROM public.units WHERE name='ZZ_SECURITY_TEST_UNIT' LIMIT 1;
  DELETE FROM public.user_units WHERE user_id=_user_id AND unit_id=_qa;
  GET DIAGNOSTICS _removed = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'removed', _removed);
END;
$function$;

REVOKE ALL ON FUNCTION public.qa_link_staff(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.qa_unlink_staff(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qa_link_staff(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.qa_unlink_staff(uuid) TO authenticated;