-- 1) bill_payments: payment lifecycle states
ALTER TABLE public.bill_payments
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS confirmed_by uuid,
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;

DO $$ BEGIN
  ALTER TABLE public.bill_payments
    ADD CONSTRAINT bill_payments_status_check
    CHECK (status IN ('pending','confirmed','rejected','cancelled'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_bill_payments_table_status
  ON public.bill_payments (table_id, status);

-- Staff of the unit can confirm/reject payments
DROP POLICY IF EXISTS "Unit staff can update bill payments" ON public.bill_payments;
CREATE POLICY "Unit staff can update bill payments"
ON public.bill_payments FOR UPDATE TO authenticated
USING (public.has_unit_access(auth.uid(), unit_id))
WITH CHECK (public.has_unit_access(auth.uid(), unit_id));

-- 2) tables: revocable public token for QR access
ALTER TABLE public.tables
  ADD COLUMN IF NOT EXISTS public_token text;

UPDATE public.tables
   SET public_token = encode(extensions.gen_random_bytes(16), 'hex')
 WHERE public_token IS NULL;

ALTER TABLE public.tables ALTER COLUMN public_token SET DEFAULT encode(extensions.gen_random_bytes(16), 'hex');
ALTER TABLE public.tables ALTER COLUMN public_token SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tables_public_token ON public.tables (public_token);

CREATE OR REPLACE FUNCTION public.rotate_table_public_token(_table_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _unit uuid;
  _new text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  SELECT unit_id INTO _unit FROM public.tables WHERE id = _table_id;
  IF _unit IS NULL THEN RAISE EXCEPTION 'TABLE_NOT_FOUND'; END IF;
  IF NOT public.has_unit_access(auth.uid(), _unit) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;

  _new := encode(extensions.gen_random_bytes(16), 'hex');
  UPDATE public.tables SET public_token = _new WHERE id = _table_id;

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, metadata)
  VALUES ('Token público da mesa rotacionado', 'security', auth.uid(), _unit, 'warning',
          jsonb_build_object('table_id', _table_id));

  RETURN _new;
END; $$;

REVOKE ALL ON FUNCTION public.rotate_table_public_token(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rotate_table_public_token(uuid) TO authenticated;

-- 3) Stripe webhook idempotency ledger
CREATE TABLE IF NOT EXISTS public.stripe_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL UNIQUE,
  event_type text NOT NULL,
  session_id text,
  order_id uuid,
  unit_id uuid,
  amount_total numeric,
  currency text,
  processed_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.stripe_webhook_events TO service_role;
ALTER TABLE public.stripe_webhook_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Developers can view stripe events" ON public.stripe_webhook_events;
CREATE POLICY "Developers can view stripe events"
ON public.stripe_webhook_events FOR SELECT TO authenticated
USING (public.is_developer(auth.uid()));

-- 4) Hardened reset functions (identity from auth.uid() only)
DROP FUNCTION IF EXISTS public.reset_order_counter(uuid, uuid);
DROP FUNCTION IF EXISTS public.reset_unit_data(uuid, uuid);

CREATE OR REPLACE FUNCTION public.reset_order_counter(_unit_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF NOT public.has_unit_access(_uid, _unit_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF NOT (public.has_role(_uid,'admin') OR public.is_developer(_uid)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- The order_number sequence is global; restarting it would affect every unit.
  -- Numbering therefore stays monotonically increasing and only the audit entry is written.
  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, description, metadata)
  VALUES ('Solicitação de reset do contador de pedidos', 'system', _uid, _unit_id, 'warning',
          'Sequência global preservada; numeração permanece crescente.',
          jsonb_build_object('unit_id', _unit_id, 'at', now()));
END; $$;

CREATE OR REPLACE FUNCTION public.reset_unit_data(_unit_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF NOT public.has_unit_access(_uid, _unit_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF NOT (public.has_role(_uid,'admin') OR public.is_developer(_uid)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE unit_id = _unit_id);
  DELETE FROM order_payments WHERE order_id IN (SELECT id FROM orders WHERE unit_id = _unit_id);
  DELETE FROM delivery_orders WHERE order_id IN (SELECT id FROM orders WHERE unit_id = _unit_id);
  DELETE FROM pix_transactions WHERE unit_id = _unit_id;
  DELETE FROM orders WHERE unit_id = _unit_id;
  DELETE FROM product_variations WHERE product_id IN (SELECT id FROM products WHERE unit_id = _unit_id);
  DELETE FROM product_addons WHERE product_id IN (SELECT id FROM products WHERE unit_id = _unit_id);
  DELETE FROM product_ingredients WHERE product_id IN (SELECT id FROM products WHERE unit_id = _unit_id);
  DELETE FROM products WHERE unit_id = _unit_id;
  DELETE FROM categories WHERE unit_id = _unit_id;
  DELETE FROM inventory_movements WHERE inventory_item_id IN (SELECT id FROM inventory_items WHERE unit_id = _unit_id);
  DELETE FROM inventory_items WHERE unit_id = _unit_id;
  DELETE FROM bill_payments WHERE unit_id = _unit_id;
  DELETE FROM tables WHERE unit_id = _unit_id;
  DELETE FROM whatsapp_messages WHERE conversation_id IN (SELECT id FROM whatsapp_conversations WHERE unit_id = _unit_id);
  DELETE FROM whatsapp_typing_status WHERE conversation_id IN (SELECT id FROM whatsapp_conversations WHERE unit_id = _unit_id);
  DELETE FROM whatsapp_conversations WHERE unit_id = _unit_id;
  DELETE FROM whatsapp_settings WHERE unit_id = _unit_id;
  DELETE FROM notifications WHERE unit_id = _unit_id;
  DELETE FROM admin_logs WHERE unit_id = _unit_id;
  DELETE FROM marketing_images WHERE unit_id = _unit_id;
  DELETE FROM credit_transactions WHERE unit_id = _unit_id;
  DELETE FROM marketing_credits WHERE unit_id = _unit_id;
  DELETE FROM cash_movements WHERE cash_register_id IN (SELECT id FROM cash_registers WHERE unit_id = _unit_id);
  DELETE FROM cash_registers WHERE unit_id = _unit_id;
  DELETE FROM prompt_history WHERE unit_id = _unit_id;
  DELETE FROM unit_settings WHERE unit_id = _unit_id;

  INSERT INTO admin_logs (action, category, user_id, unit_id, severity, description, metadata)
  VALUES ('Reset completo de unidade', 'system', _uid, _unit_id, 'warning',
          'Dados operacionais da unidade removidos pelo administrador.',
          jsonb_build_object('unit_id', _unit_id, 'at', now()));
END; $$;

REVOKE ALL ON FUNCTION public.reset_unit_data(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reset_order_counter(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_unit_data(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reset_order_counter(uuid) TO authenticated;

-- 5) Lock down other privileged functions from anonymous callers
REVOKE ALL ON FUNCTION public.ai_credit_adjust(text, numeric, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ai_system_set_status(text, public.ai_system_status, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ai_system_update_limits(text, numeric, numeric, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_unit_with_owner(text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_order_cascade(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.add_marketing_credits(uuid, uuid, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.consume_marketing_credit(uuid, uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.ai_credit_adjust(text, numeric, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_system_set_status(text, public.ai_system_status, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_system_update_limits(text, numeric, numeric, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_unit_with_owner(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_order_cascade(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_marketing_credits(uuid, uuid, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.consume_marketing_credit(uuid, uuid) TO authenticated;