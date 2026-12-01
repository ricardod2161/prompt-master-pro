ALTER TABLE public.whatsapp_settings
  ADD COLUMN IF NOT EXISTS connection_event_at timestamptz,
  ADD COLUMN IF NOT EXISTS legacy_config jsonb;