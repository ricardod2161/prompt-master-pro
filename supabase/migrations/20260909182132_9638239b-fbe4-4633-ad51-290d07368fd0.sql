CREATE OR REPLACE FUNCTION public.open_table_session(_table_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  _uid uuid := auth.uid();
  _t public.tables;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  SELECT * INTO _t FROM public.tables WHERE id = _table_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'TABLE_NOT_FOUND'; END IF;
  IF NOT public.has_unit_access(_uid, _t.unit_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  RETURN public.get_or_open_table_session(_table_id, _uid);
END; $$;

REVOKE ALL ON FUNCTION public.open_table_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_table_session(uuid) TO authenticated;