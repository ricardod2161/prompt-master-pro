-- 1. Block deleting a table that still has an open bill/session (friendly business error)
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

  -- Detach historical closed records cleanly before cascading table_sessions
  UPDATE public.notification_outbox
  SET session_id = NULL
  WHERE session_id IN (SELECT id FROM public.table_sessions WHERE table_id = OLD.id);

  UPDATE public.orders
  SET table_id = NULL, session_id = NULL
  WHERE table_id = OLD.id
     OR session_id IN (SELECT id FROM public.table_sessions WHERE table_id = OLD.id);

  UPDATE public.bill_payments
  SET session_id = NULL
  WHERE table_id = OLD.id
     OR session_id IN (SELECT id FROM public.table_sessions WHERE table_id = OLD.id);

  RETURN OLD;
END;
$function$;

DROP TRIGGER IF EXISTS trg_prevent_delete_table_with_open_session ON public.tables;
CREATE TRIGGER trg_prevent_delete_table_with_open_session
  BEFORE DELETE ON public.tables
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_delete_table_with_open_session();

REVOKE ALL ON FUNCTION public.prevent_delete_table_with_open_session() FROM PUBLIC, anon, authenticated;

-- 2. Allow deleting FREE tables with historical closed sessions without breaking historical orders/payments
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_session_id_fkey,
  ADD CONSTRAINT orders_session_id_fkey
    FOREIGN KEY (session_id) REFERENCES public.table_sessions(id) ON DELETE SET NULL;

ALTER TABLE public.bill_payments
  DROP CONSTRAINT IF EXISTS bill_payments_session_id_fkey,
  ADD CONSTRAINT bill_payments_session_id_fkey
    FOREIGN KEY (session_id) REFERENCES public.table_sessions(id) ON DELETE SET NULL;

ALTER TABLE public.notification_outbox
  DROP CONSTRAINT IF EXISTS notification_outbox_session_id_fkey,
  ADD CONSTRAINT notification_outbox_session_id_fkey
    FOREIGN KEY (session_id) REFERENCES public.table_sessions(id) ON DELETE SET NULL;
