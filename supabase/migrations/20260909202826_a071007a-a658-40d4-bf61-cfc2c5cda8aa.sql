CREATE OR REPLACE FUNCTION public.qa_reset_rate_limits()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _qa_unit uuid;
  _deleted integer := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_developer(auth.uid()) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT id INTO _qa_unit FROM public.units WHERE name = 'ZZ_SECURITY_TEST_UNIT' LIMIT 1;
  IF _qa_unit IS NULL THEN
    RETURN 0;
  END IF;

  DELETE FROM public.public_request_log l
  WHERE l.key IN (SELECT t.id::text FROM public.tables t WHERE t.unit_id = _qa_unit);
  GET DIAGNOSTICS _deleted = ROW_COUNT;

  RETURN _deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.qa_reset_rate_limits() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qa_reset_rate_limits() TO authenticated;