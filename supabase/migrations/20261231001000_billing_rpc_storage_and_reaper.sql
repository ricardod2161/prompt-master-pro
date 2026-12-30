-- Assinatura inadimplente apagada não devolve acesso.
CREATE OR REPLACE FUNCTION public.asaas_apply_webhook_event(
  _event_id text,
  _event_type text,
  _payment_id text,
  _subscription_id text,
  _customer_id text,
  _user_id uuid,
  _tier text,
  _extra_units integer,
  _next_status text,
  _next_period_end timestamp with time zone,
  _event_at timestamp with time zone
)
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

  IF _subscription_id IS NOT NULL THEN
    SELECT user_id INTO v_user_id FROM public.owner_plans WHERE asaas_subscription_id = _subscription_id LIMIT 1;
  END IF;
  IF v_user_id IS NULL AND _customer_id IS NOT NULL THEN
    SELECT user_id INTO v_user_id FROM public.owner_plans WHERE asaas_customer_id = _customer_id LIMIT 1;
  END IF;
  IF v_user_id IS NULL THEN
    v_user_id := _user_id;
  END IF;

  IF _user_id IS NOT NULL AND v_user_id IS NOT NULL AND _user_id <> v_user_id THEN
    UPDATE public.asaas_webhook_events SET status = 'user_mismatch', user_id = v_user_id WHERE event_id = _event_id;
    RETURN jsonb_build_object('result', 'user_mismatch');
  END IF;

  IF v_user_id IS NULL OR _next_status IS NULL THEN
    UPDATE public.asaas_webhook_events SET status = 'ignored', user_id = v_user_id WHERE event_id = _event_id;
    RETURN jsonb_build_object('result', 'ignored');
  END IF;

  SELECT * INTO v_current FROM public.owner_plans WHERE user_id = v_user_id FOR UPDATE;
  v_has_current := FOUND;

  IF v_has_current
     AND v_current.asaas_customer_id IS NOT NULL
     AND _customer_id IS NOT NULL
     AND v_current.asaas_customer_id <> _customer_id THEN
    UPDATE public.asaas_webhook_events SET status = 'customer_mismatch', user_id = v_user_id WHERE event_id = _event_id;
    RETURN jsonb_build_object('result', 'customer_mismatch');
  END IF;

  IF v_has_current
     AND v_current.asaas_subscription_id IS NOT NULL
     AND _subscription_id IS NOT NULL
     AND v_current.asaas_subscription_id <> _subscription_id
     AND NOT (
       v_current.status IN ('canceled', 'expired', 'incomplete')
       AND _event_type IN ('PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED')
       AND (v_current.asaas_customer_id IS NULL OR _customer_id = v_current.asaas_customer_id)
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

  IF _event_type IN ('SUBSCRIPTION_DELETED', 'SUBSCRIPTION_INACTIVATED') THEN
    v_cancel_at_end := true;
    IF v_has_current AND v_current.current_period_end IS NOT NULL AND v_current.current_period_end > now() THEN
      v_final_status := CASE WHEN v_current.status IN ('active', 'trialing') THEN v_current.status ELSE 'canceled' END;
      -- Inadimplente ou nunca pago não recupera acesso ao apagar a assinatura.
      v_final_period_end := CASE WHEN v_current.status IN ('past_due', 'incomplete') THEN now() ELSE v_current.current_period_end END;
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

-- Limites de upload (só preenche o que estiver vazio em produção)
UPDATE storage.buckets SET
  file_size_limit = COALESCE(file_size_limit, 10485760),
  allowed_mime_types = COALESCE(allowed_mime_types, ARRAY['image/jpeg','image/png','image/webp','image/gif'])
WHERE id IN ('product-images','marketing-images');

-- Reaper de reservas presas a cada 10 minutos (requer pg_cron)
DO $do$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    PERFORM cron.schedule('reclaim-stale-reservations', '*/10 * * * *', 'SELECT public.reclaim_stale_reservations(15)');
  ELSE
    RAISE WARNING 'pg_cron ausente: agende reclaim_stale_reservations manualmente.';
  END IF;
END $do$;
