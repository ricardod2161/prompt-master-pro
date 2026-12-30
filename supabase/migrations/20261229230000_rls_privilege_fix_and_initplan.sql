-- Synced production migrations (29/12/2026 - Operação Prontidão Comercial 9.5/10):
-- 1) Eliminate privilege escalation on user_roles & user_units; tighten access_overrides to authenticated
DROP POLICY IF EXISTS "Users can receive roles" ON public.user_roles;
DROP POLICY IF EXISTS "Developer manages roles" ON public.user_roles;
DROP POLICY IF EXISTS "Users can insert own user_units" ON public.user_units;

DROP POLICY IF EXISTS "Developer can manage overrides" ON public.access_overrides;
CREATE POLICY "Developer can manage overrides"
  ON public.access_overrides FOR ALL TO authenticated
  USING (public.is_developer((SELECT auth.uid())))
  WITH CHECK (public.is_developer((SELECT auth.uid())));

-- 2) Optimize all public RLS policies to use (SELECT auth.uid()) initplan
DO $$
DECLARE
  pol record;
  new_qual text;
  new_check text;
  stmt text;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (
        (coalesce(qual, '') ~ 'auth\.uid\(\)' AND coalesce(qual, '') !~ 'SELECT auth\.uid\(\)')
        OR
        (coalesce(with_check, '') ~ 'auth\.uid\(\)' AND coalesce(with_check, '') !~ 'SELECT auth\.uid\(\)')
      )
  LOOP
    new_qual := CASE WHEN pol.qual IS NOT NULL THEN regexp_replace(pol.qual, 'auth\.uid\(\)', '(SELECT auth.uid())', 'g') ELSE NULL END;
    new_check := CASE WHEN pol.with_check IS NOT NULL THEN regexp_replace(pol.with_check, 'auth\.uid\(\)', '(SELECT auth.uid())', 'g') ELSE NULL END;
    stmt := format('ALTER POLICY %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
    IF new_qual IS NOT NULL THEN stmt := stmt || ' USING (' || new_qual || ')'; END IF;
    IF new_check IS NOT NULL THEN stmt := stmt || ' WITH CHECK (' || new_check || ')'; END IF;
    EXECUTE stmt;
  END LOOP;
END $$;
