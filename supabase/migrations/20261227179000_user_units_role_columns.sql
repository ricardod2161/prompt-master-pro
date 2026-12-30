-- Papel por unidade. Precisa existir antes de 20261227180000, que já usa user_units.role.
-- Se já existir em produção como text (com DEFAULT 'admin'::text), remove o default e converte para public.app_role.
DO $do$
DECLARE _t text;
BEGIN
  SELECT udt_name INTO _t FROM information_schema.columns
  WHERE table_schema='public' AND table_name='user_units' AND column_name='role';

  IF _t = 'text' THEN
    ALTER TABLE public.user_units ALTER COLUMN role DROP DEFAULT;
    ALTER TABLE public.user_units
      ALTER COLUMN role TYPE public.app_role
      USING (
        CASE
          WHEN role IN ('admin','manager','cashier','waiter','kitchen','developer')
            THEN role::public.app_role
          ELSE NULL
        END
      );
  ELSIF _t IS NOT NULL AND _t <> 'app_role' THEN
    RAISE EXCEPTION 'user_units.role já existe com tipo % (esperado app_role ou text). Revise antes de aplicar.', _t;
  END IF;
END $do$;

ALTER TABLE public.user_units
  ADD COLUMN IF NOT EXISTS role public.app_role,
  ADD COLUMN IF NOT EXISTS is_owner boolean NOT NULL DEFAULT false;
