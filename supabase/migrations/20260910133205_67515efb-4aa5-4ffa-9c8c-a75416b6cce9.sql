ALTER TABLE public.whatsapp_settings
  ADD COLUMN IF NOT EXISTS webhook_secret text NOT NULL DEFAULT encode(extensions.gen_random_bytes(24), 'hex');

UPDATE public.whatsapp_settings
SET webhook_secret = encode(extensions.gen_random_bytes(24), 'hex')
WHERE webhook_secret IS NULL OR length(webhook_secret) < 32;