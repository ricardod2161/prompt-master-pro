-- =============================================================================
-- SPRINT FINAL DE SEGURANÇA E PRONTIDÃO COMERCIAL (Auditoria GPT + Gemini)
-- Base: commit 369f778
-- =============================================================================

-- 1) [P0-1] Revogar escrita direta em order_payments (somente via RPCs)
DROP POLICY IF EXISTS "Financial users can insert payments" ON public.order_payments;
REVOKE INSERT, UPDATE, DELETE ON public.order_payments FROM anon, authenticated;

-- 2) [Gemini P0] Exigir papel financeiro (admin/manager/cashier) em decide_bill_payment
CREATE OR REPLACE FUNCTION public.decide_bill_payment(_payment_id uuid, _approve boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _p public.bill_payments;
  _bill_total numeric;
  _confirmed numeric;
  _closed boolean := false;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;

  SELECT * INTO _p FROM public.bill_payments WHERE id = _payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_NOT_FOUND'; END IF;
  IF NOT public.can_receive_order_payment(_uid, _p.unit_id) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF _p.status <> 'pending' THEN RAISE EXCEPTION 'PAYMENT_NOT_PENDING'; END IF;

  PERFORM 1 FROM public.tables WHERE id = _p.table_id FOR UPDATE;

  UPDATE public.bill_payments
     SET status = CASE WHEN _approve THEN 'confirmed' ELSE 'rejected' END,
         confirmed_by = _uid,
         confirmed_at = now()
   WHERE id = _p.id AND status = 'pending';

  IF _approve THEN
    INSERT INTO public.notification_outbox (unit_id, payment_id, session_id, type, status)
    VALUES (_p.unit_id, _p.id, _p.session_id, 'bill_payment_confirmed', 'pending')
    ON CONFLICT (payment_id, type) WHERE payment_id IS NOT NULL DO NOTHING;

    IF _p.session_id IS NOT NULL THEN
      SELECT coalesce(sum(total_price),0) INTO _bill_total
        FROM public.orders
       WHERE session_id = _p.session_id
         AND status IN ('pending','preparing','ready','delivered');

      SELECT coalesce(sum(amount),0) INTO _confirmed
        FROM public.bill_payments
       WHERE session_id = _p.session_id AND status = 'confirmed';

      IF _bill_total > 0 AND _confirmed + 0.01 >= _bill_total THEN
        UPDATE public.orders SET status = 'completed'
         WHERE session_id = _p.session_id
           AND status IN ('pending','preparing','ready','delivered');
        UPDATE public.table_sessions
           SET status = 'closed', closed_at = now(), closed_by = _uid
         WHERE id = _p.session_id AND status = 'open';
        UPDATE public.tables SET status = 'free' WHERE id = _p.table_id;
        _closed := true;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, metadata)
  VALUES (CASE WHEN _approve THEN 'Pagamento de conta confirmado' ELSE 'Pagamento de conta rejeitado' END,
          'payment', _uid, _p.unit_id, 'info',
          jsonb_build_object('payment_id', _p.id, 'table_id', _p.table_id,
                             'session_id', _p.session_id,
                             'amount', _p.amount, 'bill_closed', _closed));

  RETURN jsonb_build_object('ok', true, 'approved', _approve, 'bill_closed', _closed,
                            'session_id', _p.session_id, 'receipt_queued', _approve);
END;
$function$;

-- 3) [P0-4] Isolamento e bloqueio de escrita direta em audio_transcription_logs
DROP POLICY IF EXISTS "Authenticated users can insert audio logs" ON public.audio_transcription_logs;
DROP POLICY IF EXISTS "Users can update audio logs for their units" ON public.audio_transcription_logs;
REVOKE INSERT, UPDATE, DELETE ON public.audio_transcription_logs FROM anon, authenticated;
DO $$
BEGIN
  ALTER POLICY "Users can view audio logs for their units" ON public.audio_transcription_logs
    USING (public.has_unit_role((SELECT auth.uid()), unit_id, 'admin', 'manager'));
EXCEPTION WHEN undefined_object THEN NULL;
END $$;

-- 4) [P0-7] Revogar escritas diretas em pix_transactions e centralizar em RPC transacional
DROP POLICY IF EXISTS "pix_staff_insert" ON public.pix_transactions;
DROP POLICY IF EXISTS "pix_staff_update" ON public.pix_transactions;
REVOKE INSERT, UPDATE, DELETE ON public.pix_transactions FROM anon, authenticated;
DO $$
BEGIN
  ALTER POLICY "pix_staff_select" ON public.pix_transactions
    USING (public.has_unit_role((SELECT auth.uid()), unit_id, 'admin', 'manager', 'cashier'));
EXCEPTION WHEN undefined_object THEN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.update_pix_transaction_status(_transaction_id uuid, _next_status text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _tx public.pix_transactions%ROWTYPE;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF _next_status NOT IN ('confirmed', 'cancelled') THEN
    RAISE EXCEPTION 'INVALID_PIX_STATUS';
  END IF;

  SELECT * INTO _tx FROM public.pix_transactions WHERE id = _transaction_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PIX_TRANSACTION_NOT_FOUND'; END IF;

  IF NOT public.can_receive_order_payment(_uid, _tx.unit_id) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF _tx.status <> 'pending' THEN
    RAISE EXCEPTION 'PIX_NOT_PENDING';
  END IF;

  IF _tx.amount IS NULL OR _tx.amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_PIX_AMOUNT';
  END IF;

  IF _tx.order_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.orders o WHERE o.id = _tx.order_id AND o.unit_id = _tx.unit_id
    ) THEN
      RAISE EXCEPTION 'PIX_ORDER_UNIT_MISMATCH';
    END IF;
  END IF;

  UPDATE public.pix_transactions
     SET status = _next_status,
         confirmed_at = CASE WHEN _next_status = 'confirmed' THEN now() ELSE confirmed_at END
   WHERE id = _tx.id;

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, metadata)
  VALUES (
    CASE WHEN _next_status = 'confirmed' THEN 'Transação Pix confirmada' ELSE 'Transação Pix cancelada' END,
    'payment', _uid, _tx.unit_id, 'info',
    jsonb_build_object('pix_transaction_id', _tx.id, 'order_id', _tx.order_id, 'amount', _tx.amount, 'status', _next_status)
  );

  RETURN jsonb_build_object('ok', true, 'id', _tx.id, 'status', _next_status);
END;
$function$;
REVOKE ALL ON FUNCTION public.update_pix_transaction_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_pix_transaction_status(uuid, text) TO authenticated, service_role;

-- 5) [P1-8] Caixa transacional (abertura, fechamento e movimentações via RPC)
DROP POLICY IF EXISTS "Financial users can insert cash registers" ON public.cash_registers;
DROP POLICY IF EXISTS "Financial users can update cash registers" ON public.cash_registers;
DROP POLICY IF EXISTS "Financial users can insert cash movements" ON public.cash_movements;
REVOKE INSERT, UPDATE, DELETE ON public.cash_registers, public.cash_movements FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.open_cash_register(_unit_id uuid, _initial_amount numeric)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _reg public.cash_registers%ROWTYPE;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF NOT public.can_receive_order_payment(_uid, _unit_id) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF _initial_amount IS NULL OR _initial_amount < 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT';
  END IF;

  PERFORM 1 FROM public.units WHERE id = _unit_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.cash_registers WHERE unit_id = _unit_id AND closed_at IS NULL) THEN
    RAISE EXCEPTION 'CASH_REGISTER_ALREADY_OPEN';
  END IF;

  INSERT INTO public.cash_registers (unit_id, initial_amount, opened_by)
  VALUES (_unit_id, _initial_amount, _uid)
  RETURNING * INTO _reg;

  INSERT INTO public.cash_movements (cash_register_id, type, amount, description, created_by)
  VALUES (_reg.id, 'opening', _initial_amount, 'Abertura de caixa', _uid);

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, metadata)
  VALUES ('Caixa aberto', 'cash', _uid, _unit_id, 'info',
          jsonb_build_object('cash_register_id', _reg.id, 'initial_amount', _initial_amount));

  RETURN to_jsonb(_reg);
END;
$function$;

CREATE OR REPLACE FUNCTION public.close_cash_register(_register_id uuid, _final_amount numeric, _notes text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _reg public.cash_registers%ROWTYPE;
  _expected numeric := 0;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF _final_amount IS NULL OR _final_amount < 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT';
  END IF;

  SELECT * INTO _reg FROM public.cash_registers WHERE id = _register_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CASH_REGISTER_NOT_FOUND'; END IF;
  IF NOT public.can_receive_order_payment(_uid, _reg.unit_id) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF _reg.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'CASH_REGISTER_ALREADY_CLOSED';
  END IF;

  SELECT COALESCE(SUM(CASE WHEN type = 'withdrawal' THEN -amount ELSE amount END), 0)
    INTO _expected
    FROM public.cash_movements
   WHERE cash_register_id = _register_id
     AND type <> 'closing';

  UPDATE public.cash_registers
     SET closed_at = now(),
         closed_by = _uid,
         final_amount = _final_amount,
         expected_amount = _expected,
         notes = _notes
   WHERE id = _register_id
   RETURNING * INTO _reg;

  INSERT INTO public.cash_movements (cash_register_id, type, amount, description, created_by)
  VALUES (_register_id, 'closing', _final_amount, 'Fechamento de caixa', _uid);

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, metadata)
  VALUES ('Caixa fechado', 'cash', _uid, _reg.unit_id, 'info',
          jsonb_build_object('cash_register_id', _register_id, 'final_amount', _final_amount, 'expected_amount', _expected));

  RETURN to_jsonb(_reg);
END;
$function$;

CREATE OR REPLACE FUNCTION public.add_cash_movement(
  _register_id uuid,
  _type public.cash_movement_type,
  _amount numeric,
  _description text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _reg public.cash_registers%ROWTYPE;
  _mov public.cash_movements%ROWTYPE;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'INVALID_AMOUNT'; END IF;
  IF _type IN ('opening', 'closing') THEN RAISE EXCEPTION 'INVALID_MOVEMENT_TYPE'; END IF;

  SELECT * INTO _reg FROM public.cash_registers WHERE id = _register_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CASH_REGISTER_NOT_FOUND'; END IF;
  IF NOT public.can_receive_order_payment(_uid, _reg.unit_id) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF _reg.closed_at IS NOT NULL THEN RAISE EXCEPTION 'CASH_REGISTER_CLOSED'; END IF;

  INSERT INTO public.cash_movements (cash_register_id, type, amount, description, created_by)
  VALUES (_register_id, _type, _amount, _description, _uid)
  RETURNING * INTO _mov;

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, metadata)
  VALUES ('Movimentação de caixa', 'cash', _uid, _reg.unit_id, 'info',
          jsonb_build_object('cash_register_id', _register_id, 'type', _type::text, 'amount', _amount));

  RETURN to_jsonb(_mov);
END;
$function$;

REVOKE ALL ON FUNCTION public.open_cash_register(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_cash_register(uuid, numeric) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.close_cash_register(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_cash_register(uuid, numeric, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.add_cash_movement(uuid, public.cash_movement_type, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_cash_movement(uuid, public.cash_movement_type, numeric, text) TO authenticated, service_role;

-- 6) [P1-11] Máquina de estados de pedidos (impede reabertura de concluído/cancelado e transições inválidas)
CREATE OR REPLACE FUNCTION public.guard_direct_order_status()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $f$
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  -- Estados terminais nunca podem ser reabertos
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'CANCELLED_ORDER_TERMINAL';
  END IF;
  IF OLD.status = 'completed' THEN
    RAISE EXCEPTION 'COMPLETED_ORDER_TERMINAL';
  END IF;

  -- Não regredir pedido já entregue para fila de cozinha
  IF OLD.status = 'delivered' AND NEW.status IN ('pending', 'preparing') THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION';
  END IF;

  -- Cozinha obrigatória para escrita direta de cliente autenticado
  IF current_user = 'authenticated'
     AND OLD.status IN ('pending','preparing') AND NEW.status IN ('delivered','completed')
     AND NOT public.has_unit_role(auth.uid(), OLD.unit_id, 'admin', 'manager') THEN
    RAISE EXCEPTION 'KITCHEN_STEP_REQUIRED';
  END IF;

  RETURN NEW;
END $f$;

-- 7) [P1-12 + Gemini] Proteger reset_unit_data com confirmação explícita, ordem de FK e proteção financeira/auditoria
CREATE OR REPLACE FUNCTION public.reset_unit_data(_unit_id uuid, _confirm_phrase text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _unit_name text;
  _is_dev boolean;
  _is_owner boolean;
  _has_financial_history boolean := false;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF NOT public.has_unit_access(_uid, _unit_id) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501'; END IF;

  _is_dev := public.is_developer(_uid);
  SELECT EXISTS (
    SELECT 1 FROM public.user_units WHERE user_id = _uid AND unit_id = _unit_id AND is_owner = true
  ) INTO _is_owner;

  IF NOT (_is_dev OR (_is_owner AND public.has_unit_role(_uid, _unit_id, 'admin'))) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT name INTO _unit_name FROM public.units WHERE id = _unit_id;
  IF _unit_name IS NULL THEN RAISE EXCEPTION 'UNIT_NOT_FOUND'; END IF;

  IF _confirm_phrase IS DISTINCT FROM ('RESETAR ' || upper(trim(_unit_name))) THEN
    RAISE EXCEPTION 'CONFIRMATION_REQUIRED';
  END IF;

  SELECT (
    EXISTS (
      SELECT 1 FROM public.order_payments p
      JOIN public.orders o ON o.id = p.order_id
      WHERE o.unit_id = _unit_id AND p.confirmed_at IS NOT NULL
    )
    OR EXISTS (
      SELECT 1 FROM public.bill_payments bp
      WHERE bp.unit_id = _unit_id AND bp.status = 'confirmed'
    )
  ) INTO _has_financial_history;

  IF _has_financial_history AND NOT _is_dev THEN
    RAISE EXCEPTION 'FINANCIAL_HISTORY_PROTECTED';
  END IF;

  DELETE FROM public.notification_outbox WHERE unit_id = _unit_id;
  DELETE FROM public.order_items WHERE order_id IN (SELECT id FROM public.orders WHERE unit_id = _unit_id);
  DELETE FROM public.order_payments WHERE order_id IN (SELECT id FROM public.orders WHERE unit_id = _unit_id);
  DELETE FROM public.delivery_orders WHERE order_id IN (SELECT id FROM public.orders WHERE unit_id = _unit_id);
  DELETE FROM public.pix_transactions WHERE unit_id = _unit_id;
  DELETE FROM public.orders WHERE unit_id = _unit_id;
  DELETE FROM public.bill_payments WHERE unit_id = _unit_id;
  DELETE FROM public.table_sessions WHERE unit_id = _unit_id;
  DELETE FROM public.tables WHERE unit_id = _unit_id;
  DELETE FROM public.product_variations WHERE product_id IN (SELECT id FROM public.products WHERE unit_id = _unit_id);
  DELETE FROM public.product_addons WHERE product_id IN (SELECT id FROM public.products WHERE unit_id = _unit_id);
  DELETE FROM public.product_ingredients WHERE product_id IN (SELECT id FROM public.products WHERE unit_id = _unit_id);
  DELETE FROM public.products WHERE unit_id = _unit_id;
  DELETE FROM public.categories WHERE unit_id = _unit_id;
  DELETE FROM public.inventory_movements WHERE inventory_item_id IN (SELECT id FROM public.inventory_items WHERE unit_id = _unit_id);
  DELETE FROM public.inventory_items WHERE unit_id = _unit_id;
  DELETE FROM public.whatsapp_messages WHERE conversation_id IN (SELECT id FROM public.whatsapp_conversations WHERE unit_id = _unit_id);
  DELETE FROM public.whatsapp_typing_status WHERE conversation_id IN (SELECT id FROM public.whatsapp_conversations WHERE unit_id = _unit_id);
  DELETE FROM public.whatsapp_conversations WHERE unit_id = _unit_id;
  DELETE FROM public.whatsapp_settings WHERE unit_id = _unit_id;
  DELETE FROM public.notifications WHERE unit_id = _unit_id;
  -- Histórico de auditoria (admin_logs) preservado propositalmente
  DELETE FROM public.marketing_images WHERE unit_id = _unit_id;
  DELETE FROM public.credit_transactions WHERE unit_id = _unit_id;
  DELETE FROM public.marketing_credits WHERE unit_id = _unit_id;
  DELETE FROM public.cash_movements WHERE cash_register_id IN (SELECT id FROM public.cash_registers WHERE unit_id = _unit_id);
  DELETE FROM public.cash_registers WHERE unit_id = _unit_id;
  DELETE FROM public.prompt_history WHERE unit_id = _unit_id;
  DELETE FROM public.unit_settings WHERE unit_id = _unit_id;

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, description, metadata)
  VALUES ('Reset completo de unidade', 'system', _uid, _unit_id, 'warning',
          'Dados operacionais da unidade removidos após confirmação explícita (admin_logs preservado).',
          jsonb_build_object('unit_id', _unit_id, 'at', now()));
END;
$function$;
-- Remove antiga sobrecarga de 1 argumento se existir para evitar ambiguidade
DROP FUNCTION IF EXISTS public.reset_unit_data(uuid);
REVOKE ALL ON FUNCTION public.reset_unit_data(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_unit_data(uuid, text) TO authenticated, service_role;

-- 8) [P1-13] Permissões de estoque por cargo (somente admin/manager alteram estoque)
DO $$
BEGIN
  ALTER POLICY "Users can insert inventory" ON public.inventory_items
    WITH CHECK (public.has_unit_role((SELECT auth.uid()), unit_id, 'admin', 'manager'));
  ALTER POLICY "Users can update inventory" ON public.inventory_items
    USING (public.has_unit_role((SELECT auth.uid()), unit_id, 'admin', 'manager'));
  ALTER POLICY "Users can delete inventory" ON public.inventory_items
    USING (public.has_unit_role((SELECT auth.uid()), unit_id, 'admin', 'manager'));
  ALTER POLICY "Users can insert inventory movements" ON public.inventory_movements
    WITH CHECK (EXISTS (
      SELECT 1 FROM public.inventory_items ii
      WHERE ii.id = inventory_movements.inventory_item_id
        AND public.has_unit_role((SELECT auth.uid()), ii.unit_id, 'admin', 'manager')
    ));
EXCEPTION WHEN undefined_object THEN NULL;
END $$;

-- 9) [Gemini] Corrigir admin_commercial_metrics para contabilizar assinantes Asaas (e legado Stripe)
CREATE OR REPLACE FUNCTION public.admin_commercial_metrics()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $function$
DECLARE _uid uuid := auth.uid(); _receipt_total numeric; _plan_counts jsonb; _extras integer; _manual integer; _trials integer;
BEGIN
  IF _uid IS NULL OR NOT public.is_developer(_uid) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501'; END IF;
  SELECT COALESCE((SELECT sum(p.amount) FROM public.order_payments p
    JOIN public.orders o ON o.id = p.order_id
    WHERE p.confirmed_at IS NOT NULL AND p.refunded_at IS NULL AND o.status <> 'cancelled' AND o.channel <> 'table'), 0)
  + COALESCE((SELECT sum(amount) FROM public.bill_payments WHERE status = 'confirmed' AND confirmed_at IS NOT NULL), 0)
  INTO _receipt_total;

  SELECT jsonb_build_object(
    'starter', count(*) FILTER (WHERE tier = 'starter'),
    'pro', count(*) FILTER (WHERE tier = 'pro'),
    'enterprise', count(*) FILTER (WHERE tier = 'enterprise')),
    COALESCE(sum(extra_units), 0)
  INTO _plan_counts, _extras
  FROM public.owner_plans
  WHERE status = 'active'
    AND COALESCE(NULLIF(asaas_subscription_id, ''), NULLIF(stripe_subscription_id, '')) IS NOT NULL;

  SELECT
    count(*) FILTER (WHERE status = 'active' AND COALESCE(NULLIF(asaas_subscription_id, ''), NULLIF(stripe_subscription_id, '')) IS NULL),
    count(*) FILTER (WHERE status = 'trialing')
  INTO _manual, _trials
  FROM public.owner_plans;

  RETURN jsonb_build_object(
    'totalUsers', (SELECT count(*) FROM public.profiles),
    'totalUnits', (SELECT count(*) FROM public.units),
    'totalOrders', (SELECT count(*) FROM public.orders),
    'totalRevenue', _receipt_total,
    'subscriptionsByTier', _plan_counts,
    'manualActivePlans', _manual,
    'trialPlans', _trials,
    'extraUnits', _extras,
    'recentOrders', (SELECT count(*) FROM public.orders WHERE created_at > now() - interval '24 hours')
  );
END;
$function$;

-- 10) [P0-6] Rastreamento persistente de tentativa de checkout Asaas (contra timeout após expiração do lock)
ALTER TABLE public.owner_plans
  ADD COLUMN IF NOT EXISTS asaas_pending_attempt_id text,
  ADD COLUMN IF NOT EXISTS asaas_pending_attempt_at timestamptz;

-- 11) [P2-16] Restringir escrita/exclusão no Storage a admin/manager da unidade (incluindo policies duplicadas)
DO $$
BEGIN
  ALTER POLICY "Unit members upload logos" ON storage.objects
    WITH CHECK (bucket_id = 'unit-logos' AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' AND public.has_unit_role((SELECT auth.uid()), ((storage.foldername(name))[1])::uuid, 'admin', 'manager'));
  ALTER POLICY "Unit members update logos" ON storage.objects
    USING (bucket_id = 'unit-logos' AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' AND public.has_unit_role((SELECT auth.uid()), ((storage.foldername(name))[1])::uuid, 'admin', 'manager'));
  ALTER POLICY "Unit members delete logos" ON storage.objects
    USING (bucket_id = 'unit-logos' AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' AND public.has_unit_role((SELECT auth.uid()), ((storage.foldername(name))[1])::uuid, 'admin', 'manager'));
EXCEPTION WHEN undefined_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER POLICY "Unit members upload product images" ON storage.objects
    WITH CHECK (bucket_id = 'product-images' AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' AND public.has_unit_role((SELECT auth.uid()), ((storage.foldername(name))[1])::uuid, 'admin', 'manager'));
  ALTER POLICY "Unit members update product images" ON storage.objects
    USING (bucket_id = 'product-images' AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' AND public.has_unit_role((SELECT auth.uid()), ((storage.foldername(name))[1])::uuid, 'admin', 'manager'));
  ALTER POLICY "Unit members delete product images" ON storage.objects
    USING (bucket_id = 'product-images' AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' AND public.has_unit_role((SELECT auth.uid()), ((storage.foldername(name))[1])::uuid, 'admin', 'manager'));
EXCEPTION WHEN undefined_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER POLICY "Unit members can write product images" ON storage.objects
    WITH CHECK (bucket_id = 'product-images' AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' AND public.has_unit_role((SELECT auth.uid()), ((storage.foldername(name))[1])::uuid, 'admin', 'manager'));
  ALTER POLICY "Unit members can update product images" ON storage.objects
    USING (bucket_id = 'product-images' AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' AND public.has_unit_role((SELECT auth.uid()), ((storage.foldername(name))[1])::uuid, 'admin', 'manager'));
  ALTER POLICY "Unit members can delete product images" ON storage.objects
    USING (bucket_id = 'product-images' AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' AND public.has_unit_role((SELECT auth.uid()), ((storage.foldername(name))[1])::uuid, 'admin', 'manager'));
EXCEPTION WHEN undefined_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER POLICY "Unit members upload marketing images" ON storage.objects
    WITH CHECK (bucket_id = 'marketing-images' AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' AND public.has_unit_role((SELECT auth.uid()), ((storage.foldername(name))[1])::uuid, 'admin', 'manager'));
  ALTER POLICY "Unit members delete marketing images" ON storage.objects
    USING (bucket_id = 'marketing-images' AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' AND public.has_unit_role((SELECT auth.uid()), ((storage.foldername(name))[1])::uuid, 'admin', 'manager'));
EXCEPTION WHEN undefined_object THEN NULL;
END $$;
