CREATE OR REPLACE FUNCTION public.stripe_apply_payment(
  _event_id text,
  _session_id text,
  _order_id uuid,
  _unit_id uuid,
  _amount numeric,
  _currency text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _order public.orders;
  _inserted boolean := false;
BEGIN
  SELECT * INTO _order FROM public.orders
   WHERE id = _order_id AND unit_id = _unit_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  -- A unicidade de stripe_session_id impede pagamento duplicado mesmo que
  -- a repetição do Stripe ocorra depois de uma falha pós-inserção.
  INSERT INTO public.order_payments (order_id, method, amount, stripe_session_id)
  VALUES (_order_id, 'credit', _amount, _session_id)
  ON CONFLICT (stripe_session_id) WHERE stripe_session_id IS NOT NULL DO NOTHING;

  _inserted := FOUND;

  IF _order.status = 'pending' THEN
    UPDATE public.orders SET status = 'preparing' WHERE id = _order_id;
  END IF;

  BEGIN
    UPDATE public.stripe_webhook_events
       SET status = 'processed',
           locked_at = NULL,
           session_id = _session_id,
           order_id = _order_id,
           unit_id = _unit_id,
           amount_total = _amount,
           currency = _currency,
           last_error = NULL
     WHERE event_id = _event_id;
  EXCEPTION WHEN unique_violation THEN
    -- A mesma sessão Stripe já foi liquidada por outro evento: nada a cobrar.
    UPDATE public.stripe_webhook_events
       SET status = 'processed',
           locked_at = NULL,
           order_id = _order_id,
           unit_id = _unit_id,
           last_error = 'duplicate_session'
     WHERE event_id = _event_id;
    RETURN jsonb_build_object('ok', true, 'payment_inserted', false, 'duplicate_session', true);
  END;

  RETURN jsonb_build_object('ok', true, 'payment_inserted', _inserted, 'duplicate_session', false);
END;
$$;

REVOKE ALL ON FUNCTION public.stripe_apply_payment(text, text, uuid, uuid, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_apply_payment(text, text, uuid, uuid, numeric, text) TO service_role;