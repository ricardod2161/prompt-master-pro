-- =============================================================================
-- 1. Restore strict NO ACTION FKs (NEVER detach historical financial records)
-- =============================================================================
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_session_id_fkey,
  ADD CONSTRAINT orders_session_id_fkey
    FOREIGN KEY (session_id) REFERENCES public.table_sessions(id) ON DELETE NO ACTION;

ALTER TABLE public.bill_payments
  DROP CONSTRAINT IF EXISTS bill_payments_session_id_fkey,
  ADD CONSTRAINT bill_payments_session_id_fkey
    FOREIGN KEY (session_id) REFERENCES public.table_sessions(id) ON DELETE NO ACTION;

ALTER TABLE public.notification_outbox
  DROP CONSTRAINT IF EXISTS notification_outbox_session_id_fkey,
  ADD CONSTRAINT notification_outbox_session_id_fkey
    FOREIGN KEY (session_id) REFERENCES public.table_sessions(id) ON DELETE NO ACTION;

CREATE OR REPLACE FUNCTION public.prevent_delete_table_with_open_session()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.table_sessions
    WHERE table_id = OLD.id AND status = 'open'
  ) THEN
    RAISE EXCEPTION 'TABLE_HAS_OPEN_BILL';
  END IF;
  RETURN OLD;
END;
$function$;

-- =============================================================================
-- 2. Soft-archive support on public.tables (preserves 100% traceability & allows number reuse)
-- =============================================================================
ALTER TABLE public.tables
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

ALTER TABLE public.tables
  DROP CONSTRAINT IF EXISTS tables_unit_id_number_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tables_unit_number_active
  ON public.tables (unit_id, number)
  WHERE archived_at IS NULL;

CREATE OR REPLACE FUNCTION public.prevent_session_on_archived_table()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.tables
    WHERE id = NEW.table_id AND archived_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'TABLE_ARCHIVED';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_prevent_session_on_archived_table ON public.table_sessions;
CREATE TRIGGER trg_prevent_session_on_archived_table
  BEFORE INSERT ON public.table_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_session_on_archived_table();

REVOKE ALL ON FUNCTION public.prevent_session_on_archived_table() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.remove_or_archive_table(_table_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _tbl public.tables%ROWTYPE;
  _has_history boolean := false;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO _tbl FROM public.tables WHERE id = _table_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TABLE_NOT_FOUND';
  END IF;

  IF NOT public.has_unit_access(_uid, _tbl.unit_id) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.has_role(_uid, 'admin')
    OR public.has_role(_uid, 'manager')
    OR public.is_developer(_uid)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF _tbl.archived_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'action', 'already_archived', 'table_id', _table_id);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.table_sessions
    WHERE table_id = _table_id AND status = 'open'
  ) THEN
    RAISE EXCEPTION 'TABLE_HAS_OPEN_BILL';
  END IF;

  SELECT (
    EXISTS (SELECT 1 FROM public.table_sessions WHERE table_id = _table_id)
    OR EXISTS (SELECT 1 FROM public.orders WHERE table_id = _table_id)
    OR EXISTS (SELECT 1 FROM public.bill_payments WHERE table_id = _table_id)
    OR EXISTS (SELECT 1 FROM public.pix_transactions WHERE table_id = _table_id)
  ) INTO _has_history;

  IF _has_history THEN
    UPDATE public.tables
    SET archived_at = now(),
        status = 'free',
        public_token = replace(gen_random_uuid()::text, '-', ''),
        updated_at = now()
    WHERE id = _table_id;

    RETURN jsonb_build_object('ok', true, 'action', 'archived', 'table_id', _table_id);
  END IF;

  DELETE FROM public.tables WHERE id = _table_id;
  RETURN jsonb_build_object('ok', true, 'action', 'deleted', 'table_id', _table_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.remove_or_archive_table(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_or_archive_table(uuid) TO authenticated, service_role;

-- =============================================================================
-- 3. Transactional RPC: deliver ONLY 'ready' orders of an open table session
-- =============================================================================
CREATE OR REPLACE FUNCTION public.deliver_ready_table_orders(_table_id uuid, _session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _tbl public.tables%ROWTYPE;
  _sess public.table_sessions%ROWTYPE;
  _delivered integer := 0;
  _in_kitchen integer := 0;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO _tbl FROM public.tables WHERE id = _table_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TABLE_NOT_FOUND';
  END IF;

  IF NOT public.has_unit_access(_uid, _tbl.unit_id) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.has_role(_uid, 'admin')
    OR public.has_role(_uid, 'manager')
    OR public.has_role(_uid, 'cashier')
    OR public.has_role(_uid, 'waiter')
    OR public.is_developer(_uid)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO _sess
  FROM public.table_sessions
  WHERE id = _session_id AND table_id = _table_id AND status = 'open'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_OPEN';
  END IF;

  UPDATE public.orders
  SET status = 'delivered', updated_at = now()
  WHERE session_id = _session_id
    AND table_id = _table_id
    AND unit_id = _tbl.unit_id
    AND status = 'ready';

  GET DIAGNOSTICS _delivered = ROW_COUNT;

  SELECT count(*)::integer INTO _in_kitchen
  FROM public.orders
  WHERE session_id = _session_id
    AND table_id = _table_id
    AND unit_id = _tbl.unit_id
    AND status IN ('pending', 'preparing');

  RETURN jsonb_build_object(
    'ok', _delivered > 0,
    'delivered_count', _delivered,
    'still_in_kitchen', _in_kitchen,
    'reason', CASE
      WHEN _delivered > 0 THEN 'DELIVERED'
      WHEN _in_kitchen > 0 THEN 'ORDERS_IN_KITCHEN'
      ELSE 'NO_READY_ORDERS'
    END
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.deliver_ready_table_orders(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deliver_ready_table_orders(uuid, uuid) TO authenticated, service_role;
