CREATE SCHEMA IF NOT EXISTS backup_wa_connect;
REVOKE ALL ON SCHEMA backup_wa_connect FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS backup_wa_connect.whatsapp_settings AS
  SELECT now() AS backed_up_at, * FROM public.whatsapp_settings;
REVOKE ALL ON ALL TABLES IN SCHEMA backup_wa_connect FROM PUBLIC, anon, authenticated;

ALTER TABLE public.whatsapp_settings
  ADD COLUMN IF NOT EXISTS provisioning_mode text NOT NULL DEFAULT 'legacy',
  ADD COLUMN IF NOT EXISTS connection_status text NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS connected_phone text,
  ADD COLUMN IF NOT EXISTS connected_at timestamptz,
  ADD COLUMN IF NOT EXISTS webhook_configured_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_qr_at timestamptz,
  ADD COLUMN IF NOT EXISTS bot_auto_enabled_at timestamptz,
  ADD COLUMN IF NOT EXISTS connection_event_at timestamptz;

DO $$ BEGIN
  ALTER TABLE public.whatsapp_settings ADD CONSTRAINT whatsapp_settings_provisioning_mode_chk
    CHECK (provisioning_mode IN ('legacy','managed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.whatsapp_settings ADD CONSTRAINT whatsapp_settings_connection_status_chk
    CHECK (connection_status IN ('unknown','pending_qr','connected','disconnected','error'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_settings_instance_name_uidx
  ON public.whatsapp_settings (instance_name) WHERE instance_name IS NOT NULL;