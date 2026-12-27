-- Staff receipts are entered at the till, without requiring a phone or sending a message.
ALTER TABLE public.bill_payments ALTER COLUMN customer_phone DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.table_checkout_summary(_table_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  u uuid; s uuid; total numeric; paid numeric; awaiting numeric; ready boolean; numbers int[];
BEGIN
  SELECT unit_id INTO u FROM public.tables WHERE id=_table_id;
  IF u IS NULL OR auth.uid() IS NULL OR public.has_unit_access(auth.uid(),u) IS NOT TRUE THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  SELECT id INTO s FROM public.table_sessions WHERE table_id=_table_id AND unit_id=u AND status='open';
  IF s IS NULL THEN RAISE EXCEPTION 'NO_OPEN_BILL'; END IF;
  SELECT coalesce(sum(total_price),0), bool_and(status='delivered'), array_agg(order_number ORDER BY order_number)
    INTO total,ready,numbers FROM public.orders
    WHERE session_id=s AND table_id=_table_id AND unit_id=u AND status IN ('pending','preparing','ready','delivered');
  IF total<=0 THEN RAISE EXCEPTION 'NO_OPEN_BILL'; END IF;
  SELECT coalesce(sum(amount) FILTER (WHERE status='confirmed'),0),
         coalesce(sum(amount) FILTER (WHERE status='pending'),0)
    INTO paid,awaiting FROM public.bill_payments WHERE session_id=s AND table_id=_table_id AND unit_id=u;
  RETURN jsonb_build_object('session',s,'total',round(total*100),'paid',round(paid*100),
    'due',round((total-paid)*100),'pending',round(awaiting*100),'ready',ready,'orders',numbers,
    'allowed',coalesce(public.can_receive_order_payment(auth.uid(),u),false),
    'cashOpen',EXISTS(SELECT FROM public.cash_registers WHERE unit_id=u AND closed_at IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.receive_table_payment(
  _table_id uuid, _session_id uuid, _expected_cents integer, _amount_cents integer, _method text, _request_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  actor uuid:=auth.uid(); u uuid; info jsonb; key_text text:='staff:'||_request_id::text;
  due integer; receipt uuid; prior public.bill_payments; closed boolean;
BEGIN
  SELECT unit_id INTO u FROM public.tables WHERE id=_table_id;
  IF actor IS NULL OR u IS NULL OR public.can_receive_order_payment(actor,u) IS NOT TRUE THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF _request_id IS NULL OR _session_id IS NULL OR _method IS NULL OR _method NOT IN ('pix','cash','credit','debit')
     OR _expected_cents IS NULL OR _amount_cents IS NULL OR _amount_cents<=0 THEN
    RAISE EXCEPTION 'INVALID_PAYMENT';
  END IF;
  PERFORM 1 FROM public.tables WHERE id=_table_id AND unit_id=u FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BILL_CHANGED'; END IF;
  SELECT * INTO prior FROM public.bill_payments WHERE table_id=_table_id AND idempotency_key=key_text;
  IF FOUND THEN
    IF prior.session_id IS DISTINCT FROM _session_id OR prior.confirmed_by IS DISTINCT FROM actor
       OR prior.status<>'confirmed' OR prior.amount*100<>_amount_cents OR prior.payment_method IS DISTINCT FROM _method THEN
      RAISE EXCEPTION 'BILL_CHANGED';
    END IF;
    RETURN jsonb_build_object('duplicate',true,'receipt',prior.id);
  END IF;
  PERFORM 1 FROM public.table_sessions WHERE table_id=_table_id AND id=_session_id AND unit_id=u AND status='open' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BILL_CHANGED'; END IF;
  PERFORM 1 FROM public.orders WHERE session_id=_session_id ORDER BY id FOR UPDATE;
  info:=public.table_checkout_summary(_table_id);
  due:=(info->>'due')::integer;
  IF (info->>'session')::uuid IS DISTINCT FROM _session_id OR _expected_cents<>due THEN RAISE EXCEPTION 'BILL_CHANGED'; END IF;
  IF (info->>'pending')::numeric>0 THEN RAISE EXCEPTION 'PENDING_PAYMENT'; END IF;
  IF _amount_cents>due THEN RAISE EXCEPTION 'AMOUNT_EXCEEDS_BALANCE'; END IF;
  IF (info->>'ready')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'NOT_DELIVERED'; END IF;
  IF EXISTS(SELECT FROM public.order_payments p JOIN public.orders o ON o.id=p.order_id
            WHERE o.session_id=_session_id AND p.confirmed_at IS NOT NULL AND p.refunded_at IS NULL) THEN
    RAISE EXCEPTION 'REVIEW_EXISTING_RECEIPT';
  END IF;
  closed:=_amount_cents=due;
  INSERT INTO public.bill_payments(table_id,unit_id,session_id,amount,customer_phone,payment_method,
    split_type,split_details,status,idempotency_key)
  VALUES (_table_id,u,_session_id,_amount_cents/100.0,NULL,_method,'custom',
    jsonb_build_object('source','staff','balance_before',due),'pending',key_text)
  RETURNING id INTO receipt;
  -- The existing cash trigger requires an open till and posts a single movement on confirmation.
  UPDATE public.bill_payments SET status='confirmed',confirmed_by=actor,confirmed_at=now()
   WHERE id=receipt AND status='pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'BILL_CHANGED'; END IF;
  IF closed THEN
    UPDATE public.orders SET status='completed' WHERE session_id=_session_id AND status='delivered';
    UPDATE public.table_sessions SET status='closed',closed_at=now(),closed_by=actor WHERE id=_session_id;
    UPDATE public.tables SET status='free',occupied_at=NULL WHERE id=_table_id;
  END IF;
  INSERT INTO public.admin_logs(action,category,user_id,unit_id,severity,metadata)
  VALUES ('Recebimento no caixa da mesa','payment',actor,u,'info',jsonb_build_object(
    'table_id',_table_id,'session_id',_session_id,'payment_id',receipt,'amount',_amount_cents/100.0,
    'method',_method,'bill_closed',closed));
  RETURN jsonb_build_object('receipt',receipt,'remaining',due-_amount_cents,'closed',closed);
END $$;
REVOKE ALL ON FUNCTION public.table_checkout_summary(uuid), public.receive_table_payment(uuid,uuid,integer,integer,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.table_checkout_summary(uuid), public.receive_table_payment(uuid,uuid,integer,integer,text,uuid) TO authenticated;

-- Protect a paid table from being reopened or voided through status buttons.
CREATE OR REPLACE FUNCTION public.guard_paid_table_orders()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF OLD.session_id IS NOT NULL AND OLD.status IS DISTINCT FROM NEW.status
     AND (OLD.status='completed' OR NEW.status='cancelled' OR (OLD.status='delivered' AND NEW.status<>'completed'))
     AND EXISTS (SELECT FROM public.bill_payments WHERE session_id=OLD.session_id AND status='confirmed')
  THEN RAISE EXCEPTION 'REFUND_REVIEW_REQUIRED'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_paid_table_orders() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS trg_guard_paid_table_orders ON public.orders;
CREATE TRIGGER trg_guard_paid_table_orders BEFORE UPDATE OF status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.guard_paid_table_orders();
NOTIFY pgrst, 'reload schema';
