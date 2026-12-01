ALTER TABLE public.whatsapp_settings DROP CONSTRAINT IF EXISTS whatsapp_settings_connection_status_chk;
ALTER TABLE public.whatsapp_settings ADD CONSTRAINT whatsapp_settings_connection_status_chk
  CHECK (connection_status IN ('unknown','pending_qr','connecting','connected','disconnected','error'));
DROP INDEX IF EXISTS public.whatsapp_settings_instance_name_uniq;
CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_settings_instance_name_uidx
  ON public.whatsapp_settings (instance_name) WHERE instance_name IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.whatsapp_instance_credentials (
  unit_id uuid PRIMARY KEY REFERENCES public.units(id) ON DELETE CASCADE,
  instance_name text NOT NULL UNIQUE,
  instance_token text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.whatsapp_instance_credentials FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.whatsapp_instance_credentials TO service_role;
ALTER TABLE public.whatsapp_instance_credentials ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.whatsapp_instance_credentials IS 'Server-only instance-scoped Evolution tokens for QR-paired (managed) units. No client policies by design.';