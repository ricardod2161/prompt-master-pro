-- Hardening de marketing_credit_reservations: deduplicação por request_id e auditoria de modelo/URL
BEGIN;

ALTER TABLE public.marketing_credit_reservations
  ADD COLUMN IF NOT EXISTS request_id text,
  ADD COLUMN IF NOT EXISTS image_url text,
  ADD COLUMN IF NOT EXISTS model_used text;

-- Índice único parcial: impede duplicidade em requisições simultâneas ou reenviadas (reserved/finalized),
-- mas permite re-tentar após uma falha estornada (refunded).
CREATE UNIQUE INDEX IF NOT EXISTS idx_marketing_credit_res_unit_req_active
  ON public.marketing_credit_reservations (unit_id, request_id)
  WHERE request_id IS NOT NULL AND status IN ('reserved', 'finalized');

-- Atualiza reserve_marketing_credit com suporte opcional e retrocompatível a _request_id
CREATE OR REPLACE FUNCTION public.reserve_marketing_credit(
  _unit_id uuid,
  _user_id uuid,
  _request_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _credits RECORD;
  _available integer;
  _res_id uuid;
  _existing public.marketing_credit_reservations%ROWTYPE;
  _req text := NULLIF(btrim(COALESCE(_request_id, '')), '');
BEGIN
  -- Idempotência por request_id na mesma unidade
  IF _req IS NOT NULL THEN
    SELECT * INTO _existing
    FROM public.marketing_credit_reservations
    WHERE unit_id = _unit_id
      AND request_id = _req
      AND status IN ('reserved', 'finalized')
    ORDER BY created_at DESC
    LIMIT 1;

    IF FOUND THEN
      IF _existing.status = 'finalized' AND _existing.image_url IS NOT NULL THEN
        RETURN jsonb_build_object(
          'ok', true,
          'idempotent_replay', true,
          'reservation_id', _existing.id,
          'image_url', _existing.image_url,
          'model_used', _existing.model_used
        );
      END IF;
      RETURN jsonb_build_object(
        'ok', false,
        'reason', 'REQUEST_IN_PROGRESS',
        'reservation_id', _existing.id
      );
    END IF;
  END IF;

  INSERT INTO public.marketing_credits (unit_id)
  VALUES (_unit_id)
  ON CONFLICT (unit_id) DO NOTHING;

  SELECT * INTO _credits
  FROM public.marketing_credits
  WHERE unit_id = _unit_id
  FOR UPDATE;

  IF _credits.reset_at <= now() THEN
    UPDATE public.marketing_credits
    SET used_credits = 0,
        total_credits = 3,
        reset_at = date_trunc('month', now()) + interval '1 month',
        updated_at = now()
    WHERE unit_id = _unit_id;

    INSERT INTO public.credit_transactions (unit_id, user_id, type, amount, description)
    VALUES (_unit_id, _user_id, 'monthly_reset', 3, 'Reset mensal de créditos gratuitos');

    SELECT * INTO _credits
    FROM public.marketing_credits
    WHERE unit_id = _unit_id;
  END IF;

  _available := (_credits.total_credits + _credits.bonus_credits) - _credits.used_credits;
  IF _available <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'INSUFFICIENT_MARKETING_CREDITS', 'available', 0);
  END IF;

  UPDATE public.marketing_credits
  SET used_credits = used_credits + 1,
      updated_at = now()
  WHERE unit_id = _unit_id;

  BEGIN
    INSERT INTO public.marketing_credit_reservations (unit_id, user_id, status, request_id)
    VALUES (_unit_id, _user_id, 'reserved', _req)
    RETURNING id INTO _res_id;
  EXCEPTION WHEN unique_violation THEN
    -- Concorrência simultânea com o mesmo request_id: desfaz o incremento e informa em andamento
    UPDATE public.marketing_credits
    SET used_credits = GREATEST(0, used_credits - 1),
        updated_at = now()
    WHERE unit_id = _unit_id;

    RETURN jsonb_build_object('ok', false, 'reason', 'REQUEST_IN_PROGRESS');
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'reservation_id', _res_id,
    'available', _available - 1
  );
END;
$function$;

-- Atualiza finalize_marketing_credit para registrar image_url e model_used (retrocompatível)
CREATE OR REPLACE FUNCTION public.finalize_marketing_credit(
  _reservation_id uuid,
  _image_url text DEFAULT NULL,
  _model_used text DEFAULT NULL
)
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
  SET status = 'finalized',
      image_url = COALESCE(_image_url, image_url),
      model_used = COALESCE(_model_used, model_used),
      updated_at = now()
  WHERE id = _reservation_id;

  INSERT INTO public.credit_transactions (unit_id, user_id, type, amount, description)
  VALUES (_res.unit_id, _res.user_id, 'usage', -1, 'Geração de imagem de marketing');

  RETURN true;
END;
$function$;

-- Mantém apenas service_role com EXECUTE
REVOKE ALL ON FUNCTION public.reserve_marketing_credit(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_marketing_credit(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.finalize_marketing_credit(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_marketing_credit(uuid, text, text) TO service_role;

COMMIT;
