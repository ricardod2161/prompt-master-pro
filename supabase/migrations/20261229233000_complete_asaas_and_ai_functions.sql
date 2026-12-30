-- =============================================================================
-- Migration: Complete Asaas Financial, Checkout Lock, Webhook & AI Reservation RPCs
-- Purpose: Version 100% of live Supabase SQL definitions for full Git rebuildability
-- =============================================================================

-- 1. Ensure owner_plans table exists (full schema matching live DB)
CREATE TABLE IF NOT EXISTS public.owner_plans (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  tier text NOT NULL DEFAULT 'starter',
  status text NOT NULL DEFAULT 'trialing',
  extra_units integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  stripe_customer_id text,
  stripe_subscription_id text,
  stripe_event_created_at bigint NOT NULL DEFAULT 0,
  current_period_end timestamptz,
  billing_provider text NOT NULL DEFAULT 'asaas',
  asaas_customer_id text,
  asaas_subscription_id text,
  asaas_last_event_at timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  checkout_lock_until timestamptz,
  checkout_lock_id uuid
);
ALTER TABLE public.owner_plans ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'owner_plans' AND policyname = 'owner_plans_select_own'
  ) THEN
    CREATE POLICY owner_plans_select_own ON public.owner_plans
      FOR SELECT TO authenticated
      USING ((SELECT auth.uid()) = user_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_owner_plans_asaas_sub
  ON public.owner_plans (asaas_subscription_id)
  WHERE asaas_subscription_id IS NOT NULL;

-- 2. Ensure asaas_webhook_events table exists (exact columns used by asaas_apply_webhook_event)
CREATE TABLE IF NOT EXISTS public.asaas_webhook_events (
  event_id text PRIMARY KEY,
  event_type text NOT NULL,
  payment_id text,
  subscription_id text,
  user_id uuid,
  status text NOT NULL DEFAULT 'processed',
  processed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.asaas_webhook_events ENABLE ROW LEVEL SECURITY;

-- 3. Verbatim SQL Functions (6 live RPCs)

-- Function: public.ai_finalize_reservation
CREATE OR REPLACE FUNCTION public.ai_finalize_reservation(_reservation_id uuid, _model text DEFAULT NULL::text, _tokens_in integer DEFAULT 0, _tokens_out integer DEFAULT 0, _cost_usd numeric DEFAULT 0, _response_ms integer DEFAULT NULL::integer, _metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Só finaliza se ainda estiver no estado 'reserved' (nunca finaliza reserva já estornada!)
  UPDATE public.ai_system_transactions
     SET model = COALESCE(_model, model),
         tokens_input = COALESCE(_tokens_in, tokens_input),
         tokens_output = COALESCE(_tokens_out, tokens_output),
         estimated_cost_usd = COALESCE(_cost_usd, estimated_cost_usd),
         response_time_ms = COALESCE(_response_ms, response_time_ms),
         metadata = COALESCE(metadata, '{}'::jsonb) || COALESCE(_metadata, '{}'::jsonb) || jsonb_build_object('reservation_state', 'confirmed')
   WHERE id = _reservation_id
     AND COALESCE(metadata->>'reservation_state', '') = 'reserved';
  RETURN FOUND;
END;
$function$;

-- Function: public.ai_refund_reservation
CREATE OR REPLACE FUNCTION public.ai_refund_reservation(_reservation_id uuid, _reason text DEFAULT 'provider_error'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tx public.ai_system_transactions%ROWTYPE;
  _refund_amount numeric;
BEGIN
  SELECT * INTO _tx FROM public.ai_system_transactions WHERE id = _reservation_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  END IF;
  IF COALESCE(_tx.metadata->>'reservation_state', '') <> 'reserved' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ALREADY_FINALIZED');
  END IF;

  _refund_amount := ABS(_tx.amount);
  UPDATE public.ai_system_wallets
     SET available_credits = available_credits + _refund_amount,
         used_credits = GREATEST(0, used_credits - _refund_amount),
         updated_at = now()
   WHERE system_id = _tx.system_id;

  UPDATE public.ai_system_transactions
     SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('reservation_state', 'refunded', 'refund_reason', _reason)
   WHERE id = _reservation_id;

  RETURN jsonb_build_object('ok', true, 'refunded', _refund_amount);
END;
$function$;

-- Function: public.ai_reserve_credits
CREATE OR REPLACE FUNCTION public.ai_reserve_credits(_system_slug text, _amount numeric, _user_id uuid DEFAULT NULL::uuid, _unit_id uuid DEFAULT NULL::uuid, _model text DEFAULT NULL::text, _metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _sys public.ai_systems;
  _w public.ai_system_wallets;
  _today_used numeric;
  _month_used numeric;
  _tx_id uuid;
BEGIN
  SELECT * INTO _sys FROM public.ai_systems WHERE slug = _system_slug;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'SYSTEM_NOT_FOUND', 'available', 0);
  END IF;
  IF _sys.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'SYSTEM_' || upper(_sys.status::text), 'available', 0);
  END IF;

  SELECT * INTO _w FROM public.ai_system_wallets WHERE system_id = _sys.id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'WALLET_NOT_FOUND', 'available', 0);
  END IF;

  IF _w.available_credits < _amount THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'INSUFFICIENT_CREDITS', 'available', _w.available_credits);
  END IF;

  IF _w.daily_limit IS NOT NULL THEN
    SELECT COALESCE(SUM(ABS(amount)), 0) INTO _today_used
      FROM public.ai_system_transactions
     WHERE system_id = _sys.id
       AND type = 'debit'
       AND COALESCE(metadata->>'reservation_state', '') <> 'refunded'
       AND created_at >= date_trunc('day', now());
    IF _today_used + _amount > _w.daily_limit THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'DAILY_LIMIT_EXCEEDED', 'available', _w.available_credits);
    END IF;
  END IF;

  IF _w.monthly_limit IS NOT NULL THEN
    SELECT COALESCE(SUM(ABS(amount)), 0) INTO _month_used
      FROM public.ai_system_transactions
     WHERE system_id = _sys.id
       AND type = 'debit'
       AND COALESCE(metadata->>'reservation_state', '') <> 'refunded'
       AND created_at >= date_trunc('month', now());
    IF _month_used + _amount > _w.monthly_limit THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'MONTHLY_LIMIT_EXCEEDED', 'available', _w.available_credits);
    END IF;
  END IF;

  UPDATE public.ai_system_wallets
     SET available_credits = available_credits - _amount,
         used_credits = used_credits + _amount,
         last_used_at = now(),
         updated_at = now()
   WHERE system_id = _sys.id;

  INSERT INTO public.ai_system_transactions (
    system_id, user_id, unit_id, type, amount, model, metadata
  )
  VALUES (
    _sys.id, _user_id, _unit_id, 'debit', -_amount, _model,
    COALESCE(_metadata, '{}'::jsonb) || jsonb_build_object('reservation_state', 'reserved')
  )
  RETURNING id INTO _tx_id;

  RETURN jsonb_build_object('ok', true, 'reservation_id', _tx_id, 'available', _w.available_credits - _amount);
END;
$function$;

-- Function: public.asaas_apply_webhook_event
CREATE OR REPLACE FUNCTION public.asaas_apply_webhook_event(_event_id text, _event_type text, _payment_id text, _subscription_id text, _customer_id text, _user_id uuid, _tier text, _extra_units integer, _next_status text, _next_period_end timestamp with time zone, _event_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_inserted text;
  v_user_id uuid := _user_id;
  v_current public.owner_plans%ROWTYPE;
  v_has_current boolean := false;
  v_final_status text := _next_status;
  v_cancel_at_end boolean := false;
  v_final_period_end timestamptz := _next_period_end;
BEGIN
  INSERT INTO public.asaas_webhook_events (
    event_id, event_type, payment_id, subscription_id, user_id, status, processed_at
  )
  VALUES (
    _event_id, _event_type, _payment_id, _subscription_id, _user_id, 'processing', now()
  )
  ON CONFLICT (event_id) DO NOTHING
  RETURNING event_id INTO v_inserted;

  IF v_inserted IS NULL THEN
    RETURN jsonb_build_object('result', 'duplicate');
  END IF;

  IF v_user_id IS NULL AND _subscription_id IS NOT NULL THEN
    SELECT user_id INTO v_user_id FROM public.owner_plans WHERE asaas_subscription_id = _subscription_id LIMIT 1;
  END IF;
  IF v_user_id IS NULL AND _customer_id IS NOT NULL THEN
    SELECT user_id INTO v_user_id FROM public.owner_plans WHERE asaas_customer_id = _customer_id LIMIT 1;
  END IF;

  IF v_user_id IS NULL OR _next_status IS NULL THEN
    UPDATE public.asaas_webhook_events SET status = 'ignored', user_id = v_user_id WHERE event_id = _event_id;
    RETURN jsonb_build_object('result', 'ignored');
  END IF;

  SELECT * INTO v_current FROM public.owner_plans WHERE user_id = v_user_id FOR UPDATE;
  v_has_current := FOUND;

  IF v_has_current
     AND v_current.asaas_subscription_id IS NOT NULL
     AND _subscription_id IS NOT NULL
     AND v_current.asaas_subscription_id <> _subscription_id
     AND NOT (
       v_current.status IN ('canceled', 'expired', 'incomplete')
       AND _event_type IN ('PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED')
     ) THEN
    UPDATE public.asaas_webhook_events SET status = 'stale_subscription', user_id = v_user_id WHERE event_id = _event_id;
    RETURN jsonb_build_object('result', 'stale_subscription');
  END IF;

  IF v_has_current
     AND v_current.asaas_last_event_at IS NOT NULL
     AND _event_at IS NOT NULL
     AND _event_at < v_current.asaas_last_event_at THEN
    UPDATE public.asaas_webhook_events SET status = 'out_of_order', user_id = v_user_id WHERE event_id = _event_id;
    RETURN jsonb_build_object('result', 'out_of_order');
  END IF;

  -- Preserva acesso até o fim do período já pago/teste quando a assinatura é cancelada (sem estorno)
  IF _event_type IN ('SUBSCRIPTION_DELETED', 'SUBSCRIPTION_INACTIVATED') THEN
    v_cancel_at_end := true;
    IF v_has_current AND v_current.current_period_end IS NOT NULL AND v_current.current_period_end > now() THEN
      v_final_status := CASE WHEN v_current.status IN ('active', 'trialing') THEN v_current.status ELSE 'canceled' END;
      v_final_period_end := v_current.current_period_end;
    ELSE
      v_final_status := 'canceled';
    END IF;
  ELSIF _event_type = 'PAYMENT_REFUNDED' THEN
    v_cancel_at_end := true;
    v_final_status := 'canceled';
    v_final_period_end := now();
  ELSIF _event_type IN ('PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED') THEN
    v_cancel_at_end := false;
  ELSIF v_has_current THEN
    v_cancel_at_end := v_current.cancel_at_period_end;
  END IF;

  INSERT INTO public.owner_plans (
    user_id, tier, status, cancel_at_period_end, extra_units, billing_provider,
    asaas_customer_id, asaas_subscription_id, current_period_end,
    asaas_last_event_at, updated_at
  )
  VALUES (
    v_user_id,
    COALESCE(NULLIF(_tier, ''), CASE WHEN v_has_current THEN v_current.tier END, 'starter'),
    v_final_status,
    v_cancel_at_end,
    COALESCE(_extra_units, CASE WHEN v_has_current THEN v_current.extra_units END, 0),
    'asaas',
    COALESCE(_customer_id, CASE WHEN v_has_current THEN v_current.asaas_customer_id END),
    COALESCE(_subscription_id, CASE WHEN v_has_current THEN v_current.asaas_subscription_id END),
    COALESCE(v_final_period_end, CASE WHEN v_has_current THEN v_current.current_period_end END),
    COALESCE(_event_at, now()),
    now()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    tier = EXCLUDED.tier,
    status = EXCLUDED.status,
    cancel_at_period_end = EXCLUDED.cancel_at_period_end,
    extra_units = EXCLUDED.extra_units,
    billing_provider = 'asaas',
    asaas_customer_id = COALESCE(EXCLUDED.asaas_customer_id, owner_plans.asaas_customer_id),
    asaas_subscription_id = COALESCE(EXCLUDED.asaas_subscription_id, owner_plans.asaas_subscription_id),
    current_period_end = COALESCE(EXCLUDED.current_period_end, owner_plans.current_period_end),
    asaas_last_event_at = EXCLUDED.asaas_last_event_at,
    updated_at = now();

  UPDATE public.asaas_webhook_events SET status = 'applied', user_id = v_user_id WHERE event_id = _event_id;
  RETURN jsonb_build_object(
    'result', 'applied',
    'status', v_final_status,
    'cancel_at_period_end', v_cancel_at_end,
    'user_id', v_user_id
  );
END;
$function$;

-- Function: public.asaas_claim_checkout_lock
CREATE OR REPLACE FUNCTION public.asaas_claim_checkout_lock(_user_id uuid, _lock_id uuid, _ttl_seconds integer DEFAULT 60)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cur public.owner_plans%ROWTYPE;
BEGIN
  -- Trava transacional por usuário: elimina race condition mesmo se ainda não houver linha em owner_plans
  PERFORM pg_advisory_xact_lock(hashtext(_user_id::text));

  SELECT * INTO v_cur FROM public.owner_plans WHERE user_id = _user_id FOR UPDATE;
  IF FOUND THEN
    IF v_cur.checkout_lock_until IS NOT NULL
       AND v_cur.checkout_lock_until > now()
       AND v_cur.checkout_lock_id IS DISTINCT FROM _lock_id THEN
      RETURN jsonb_build_object('result', 'busy');
    END IF;

    UPDATE public.owner_plans
       SET checkout_lock_id = _lock_id,
           checkout_lock_until = now() + make_interval(secs => _ttl_seconds),
           updated_at = now()
     WHERE user_id = _user_id;
  ELSE
    INSERT INTO public.owner_plans (
      user_id, tier, status, extra_units, billing_provider,
      checkout_lock_id, checkout_lock_until, updated_at
    )
    VALUES (
      _user_id, 'starter', 'incomplete', 0, 'asaas',
      _lock_id, now() + make_interval(secs => _ttl_seconds), now()
    );
  END IF;

  RETURN jsonb_build_object('result', 'claimed', 'lock_id', _lock_id);
END;
$function$;

-- Function: public.asaas_release_checkout_lock
CREATE OR REPLACE FUNCTION public.asaas_release_checkout_lock(_user_id uuid, _lock_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.owner_plans
     SET checkout_lock_id = NULL,
         checkout_lock_until = NULL,
         updated_at = now()
   WHERE user_id = _user_id
     AND checkout_lock_id = _lock_id;
END;
$function$;

-- 4. Lock down execution to service_role only (no anon/authenticated direct invocation)
DO $$
DECLARE
  fn_sig text;
BEGIN
  FOR fn_sig IN
    SELECT p.oid::regprocedure::text
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'asaas_apply_webhook_event',
        'asaas_claim_checkout_lock',
        'asaas_release_checkout_lock',
        'ai_reserve_credits',
        'ai_finalize_reservation',
        'ai_refund_reservation'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn_sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn_sig);
  END LOOP;
END $$;
