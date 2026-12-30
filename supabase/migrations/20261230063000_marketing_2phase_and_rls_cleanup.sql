-- 1. Explicitly ensure legacy global admin policies do NOT exist on user_roles / user_units
DROP POLICY IF EXISTS "Admins can manage all roles" ON public.user_roles;
DROP POLICY IF EXISTS "Admins can manage user units" ON public.user_units;

-- 2. 2-Phase Marketing Credit Reservations (reserve before paid AI call, finalize on persistence, refund on failure, idempotent stale reaper)
CREATE TABLE IF NOT EXISTS public.marketing_credit_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'finalized', 'refunded')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.marketing_credit_reservations ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_marketing_res_stale
  ON public.marketing_credit_reservations (status, created_at)
  WHERE status = 'reserved';

CREATE OR REPLACE FUNCTION public.reserve_marketing_credit(_unit_id uuid, _user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _credits RECORD;
  _available integer;
  _res_id uuid;
BEGIN
  INSERT INTO public.marketing_credits (unit_id) VALUES (_unit_id) ON CONFLICT (unit_id) DO NOTHING;
  SELECT * INTO _credits FROM public.marketing_credits WHERE unit_id = _unit_id FOR UPDATE;

  IF _credits.reset_at <= now() THEN
    UPDATE public.marketing_credits
    SET used_credits = 0, total_credits = 3,
        reset_at = date_trunc('month', now()) + interval '1 month',
        updated_at = now()
    WHERE unit_id = _unit_id;
    INSERT INTO public.credit_transactions (unit_id, user_id, type, amount, description)
    VALUES (_unit_id, _user_id, 'monthly_reset', 3, 'Reset mensal de créditos gratuitos');
    SELECT * INTO _credits FROM public.marketing_credits WHERE unit_id = _unit_id;
  END IF;

  _available := (_credits.total_credits + _credits.bonus_credits) - _credits.used_credits;
  IF _available <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'INSUFFICIENT_MARKETING_CREDITS', 'available', 0);
  END IF;

  UPDATE public.marketing_credits
  SET used_credits = used_credits + 1, updated_at = now()
  WHERE unit_id = _unit_id;

  INSERT INTO public.marketing_credit_reservations (unit_id, user_id, status)
  VALUES (_unit_id, _user_id, 'reserved')
  RETURNING id INTO _res_id;

  RETURN jsonb_build_object('ok', true, 'reservation_id', _res_id, 'available', _available - 1);
END;
$function$;

CREATE OR REPLACE FUNCTION public.finalize_marketing_credit(_reservation_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _res public.marketing_credit_reservations%ROWTYPE;
BEGIN
  SELECT * INTO _res
  FROM public.marketing_credit_reservations
  WHERE id = _reservation_id AND status = 'reserved'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE public.marketing_credit_reservations
  SET status = 'finalized', updated_at = now()
  WHERE id = _reservation_id;

  INSERT INTO public.credit_transactions (unit_id, user_id, type, amount, description)
  VALUES (_res.unit_id, _res.user_id, 'usage', -1, 'Geração de imagem de marketing');

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.refund_marketing_credit(_reservation_id uuid, _reason text DEFAULT 'generation_failed')
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _res public.marketing_credit_reservations%ROWTYPE;
BEGIN
  SELECT * INTO _res
  FROM public.marketing_credit_reservations
  WHERE id = _reservation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  END IF;

  IF _res.status = 'refunded' THEN
    RETURN jsonb_build_object('ok', true, 'already_refunded', true);
  END IF;

  IF _res.status <> 'reserved' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ALREADY_FINALIZED');
  END IF;

  UPDATE public.marketing_credit_reservations
  SET status = 'refunded', reason = _reason, updated_at = now()
  WHERE id = _reservation_id;

  UPDATE public.marketing_credits
  SET used_credits = GREATEST(0, used_credits - 1), updated_at = now()
  WHERE unit_id = _res.unit_id;

  RETURN jsonb_build_object('ok', true, 'refunded', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.reclaim_stale_reservations(_max_age_minutes integer DEFAULT 15)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _cutoff timestamptz := now() - make_interval(mins => GREATEST(1, _max_age_minutes));
  _ai_rec RECORD;
  _mkt_rec RECORD;
  _ai_count integer := 0;
  _mkt_count integer := 0;
BEGIN
  FOR _ai_rec IN
    SELECT id FROM public.ai_system_transactions
    WHERE COALESCE(metadata->>'reservation_state', '') = 'reserved'
      AND created_at < _cutoff
    LIMIT 100
  LOOP
    PERFORM public.ai_refund_reservation(_ai_rec.id, 'stale_reservation_reclaimed');
    _ai_count := _ai_count + 1;
  END LOOP;

  FOR _mkt_rec IN
    SELECT id FROM public.marketing_credit_reservations
    WHERE status = 'reserved'
      AND created_at < _cutoff
    LIMIT 100
  LOOP
    PERFORM public.refund_marketing_credit(_mkt_rec.id, 'stale_reservation_reclaimed');
    _mkt_count := _mkt_count + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'ai_reclaimed', _ai_count, 'marketing_reclaimed', _mkt_count);
END;
$function$;

-- Lock down all 4 new RPCs to service_role only
REVOKE ALL ON FUNCTION public.reserve_marketing_credit(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_marketing_credit(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.finalize_marketing_credit(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_marketing_credit(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.refund_marketing_credit(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_marketing_credit(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.reclaim_stale_reservations(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reclaim_stale_reservations(integer) TO service_role;
