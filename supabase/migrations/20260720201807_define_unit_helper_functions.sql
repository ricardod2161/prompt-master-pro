-- Define funções que migrations posteriores já referenciam (rebuild do zero).
-- Só cria se não existirem: não sobrescreve o que já roda em produção.
DO $do$
BEGIN
  IF to_regprocedure('public.get_default_unit(uuid)') IS NULL THEN
    CREATE FUNCTION public.get_default_unit(_user_id uuid) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
      SELECT unit_id FROM public.user_units
      WHERE user_id = _user_id AND _user_id = auth.uid()
      ORDER BY is_default DESC NULLS LAST, created_at LIMIT 1
    $f$;
  END IF;
  IF to_regprocedure('public.get_user_units(uuid)') IS NULL THEN
    CREATE FUNCTION public.get_user_units(_user_id uuid)
    RETURNS TABLE(address text, id uuid, is_default boolean, name text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
      SELECT u.address, u.id, uu.is_default, u.name
      FROM public.user_units uu JOIN public.units u ON u.id = uu.unit_id
      WHERE uu.user_id = _user_id AND _user_id = auth.uid()
    $f$;
  END IF;
END $do$;
