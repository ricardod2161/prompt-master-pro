DROP POLICY IF EXISTS "Anon can read tables minimally for QR ordering" ON public.tables;
REVOKE SELECT ON public.tables FROM anon;
REVOKE ALL ON public.stripe_webhook_events FROM anon;
GRANT UPDATE ON public.tables TO anon;