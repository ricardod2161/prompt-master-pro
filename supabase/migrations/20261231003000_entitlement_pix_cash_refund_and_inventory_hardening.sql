-- =============================================================================
-- SPRINT CORREÇÃO P0/P1 (Auditoria independente b02b64e)
-- 1) Entitlement efetivo por unidade no servidor (unit_has_active_subscription)
-- 2) Fencing/tentativa durável no checkout Asaas + distinção de cancelamento remoto
-- 3) Confirmação Pix unificada e idempotente com order_payments
-- 4) add_cash_movement restrito a withdrawal/deposit
-- 5) add_inventory_movement exigindo cargo admin/manager na unidade
-- 6) refund_and_cancel_order permitido em pedidos completed (via GUC transacional)
-- 7) reset_unit_data protegendo também histórico de caixa
-- =============================================================================

-- 1) [P0-1] Entitlement efetivo por unidade no backend -------------------------
CREATE OR REPLACE FUNCTION public.unit_has_active_subscription(_unit_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_units uu
    JOIN auth.users au ON au.id = uu.user_id
    LEFT JOIN public.owner_plans op ON op.user_id = uu.user_id
    WHERE uu.unit_id = _unit_id
      AND uu.is_owner = true
      AND (
        -- Desenvolvedor da plataforma
        public.is_developer(uu.user_id)
        -- Override manual ativo e dentro da validade
        OR EXISTS (
          SELECT 1 FROM public.access_overrides ao
          WHERE ao.user_id = uu.user_id
            AND ao.is_active = true
            AND (ao.expires_at IS NULL OR ao.expires_at > now())
        )
        -- Assinatura ativa, trial ou canceling/canceled ainda dentro do período pago
        OR (
          op.user_id IS NOT NULL
          AND (
            (op.status IN ('active', 'trialing') AND (op.current_period_end IS NULL OR op.current_period_end > now()))
            OR (op.status = 'canceled' AND op.current_period_end IS NOT NULL AND op.current_period_end > now())
          )
        )
        -- Auto-trial de 30 dias para contas novas sem registro em owner_plans
        OR (
          op.user_id IS NULL
          AND au.created_at + interval '30 days' > now()
        )
      )
  );
$function$;
REVOKE ALL ON FUNCTION public.unit_has_active_subscription(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unit_has_active_subscription(uuid) TO authenticated, service_role;

-- Aplicar entitlement efetivo na criação de novos pedidos (PDV/Delivery/Mesa)
CREATE OR REPLACE FUNCTION public.create_staff_order_v2(
  _unit_id uuid,
  _channel order_channel,
  _items jsonb,
  _table_id uuid DEFAULT NULL::uuid,
  _customer_name text DEFAULT NULL::text,
  _customer_phone text DEFAULT NULL::text,
  _notes text DEFAULT NULL::text,
  _payments jsonb DEFAULT '[]'::jsonb,
  _delivery_address text DEFAULT NULL::text,
  _payment_method payment_method DEFAULT NULL::payment_method,
  _change_for numeric DEFAULT NULL::numeric,
  _expected_total numeric DEFAULT NULL::numeric
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _uid uuid:=auth.uid(); _quote jsonb; _order public.orders; _session_id uuid; _method public.payment_method; _amount numeric;
BEGIN
  IF _uid IS NULL OR NOT public.has_unit_access(_uid,_unit_id) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF NOT public.unit_has_active_subscription(_unit_id) THEN RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED' USING ERRCODE = '42501'; END IF;
  IF (_channel='table') <> (_table_id IS NOT NULL) THEN RAISE EXCEPTION 'TABLE_NOT_FOUND'; END IF;
  IF _channel='delivery' AND nullif(trim(coalesce(_delivery_address,'')),'') IS NULL THEN RAISE EXCEPTION 'DELIVERY_ADDRESS_REQUIRED'; END IF;
  _quote:=public.quote_order_items(_unit_id,_items,_channel='delivery',true);
  IF _expected_total IS NOT NULL AND round(_expected_total,2)<>(_quote->>'total')::numeric THEN RAISE EXCEPTION 'PRICE_CHANGED'; END IF;
  IF _table_id IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM public.tables WHERE id=_table_id AND unit_id=_unit_id AND archived_at IS NULL) THEN RAISE EXCEPTION 'TABLE_NOT_FOUND'; END IF;
    _session_id:=public.open_table_session(_table_id);
  END IF;
  IF jsonb_typeof(_payments)<>'array' THEN RAISE EXCEPTION 'INVALID_PAYMENT'; END IF;
  IF jsonb_array_length(_payments)>0 THEN
    IF jsonb_array_length(_payments)<>1 OR NOT public.can_receive_order_payment(_uid,_unit_id) OR _channel='table' THEN RAISE EXCEPTION 'FORBIDDEN_PAYMENT'; END IF;
    _method:=(_payments->0->>'method')::public.payment_method;
    _amount:=(_payments->0->>'amount')::numeric;
    IF _amount IS NULL OR round(_amount,2)<>(_quote->>'total')::numeric THEN RAISE EXCEPTION 'PAYMENT_TOTAL_MISMATCH'; END IF;
  ELSE _method:=_payment_method; END IF;
  IF _method='cash' AND _change_for IS NOT NULL AND _change_for<(_quote->>'total')::numeric THEN RAISE EXCEPTION 'INVALID_CHANGE'; END IF;
  INSERT INTO public.orders(unit_id,table_id,session_id,channel,status,total_price,customer_name,customer_phone,notes,payment_method,change_for,delivery_fee)
    VALUES(_unit_id,_table_id,_session_id,_channel,'pending',(_quote->>'total')::numeric,left(nullif(trim(_customer_name),''),100),left(_customer_phone,25),left(_notes,500),_method::text,
    CASE WHEN _method='cash' THEN _change_for ELSE NULL END,(_quote->>'delivery_fee')::numeric) RETURNING * INTO _order;
  PERFORM public.insert_quoted_order_items(_order.id,_quote->'items');
  IF _channel='delivery' THEN INSERT INTO public.delivery_orders(order_id,address) VALUES(_order.id,left(trim(_delivery_address),500)); END IF;
  IF _table_id IS NOT NULL THEN UPDATE public.tables SET status='occupied' WHERE id=_table_id; END IF;
  IF _amount IS NOT NULL THEN PERFORM public.confirm_order_receipt(_order.id,_method); END IF;
  RETURN jsonb_build_object('order_id',_order.id,'order_number',_order.order_number,'total_price',_order.total_price);
END $function$;

-- Aplicar entitlement efetivo em pedidos públicos via QR Code da mesa
CREATE OR REPLACE FUNCTION public.create_public_table_order(
  _table_token text,
  _items jsonb,
  _customer_name text DEFAULT NULL::text,
  _customer_phone text DEFAULT NULL::text,
  _payment_method text DEFAULT NULL::text,
  _change_for numeric DEFAULT NULL::numeric
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _table public.tables; _order public.orders; _name text; _phone text; _method text; _session_id uuid; _quote jsonb;
BEGIN
  IF _table_token IS NULL OR length(_table_token)<16 THEN RAISE EXCEPTION 'INVALID_TABLE_TOKEN'; END IF;
  SELECT * INTO _table FROM public.tables WHERE public_token=_table_token AND archived_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_TABLE_TOKEN'; END IF;
  IF NOT public.unit_has_active_subscription(_table.unit_id) THEN RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED' USING ERRCODE = '42501'; END IF;
  IF NOT public.hit_rate_limit('public_order',_table.id::text,12,600) THEN RAISE EXCEPTION 'RATE_LIMITED'; END IF;
  IF _items IS NULL OR jsonb_typeof(_items)<>'array' OR jsonb_array_length(_items)>50 THEN RAISE EXCEPTION 'INVALID_ITEMS'; END IF;
  _name:=left(trim(nullif(regexp_replace(coalesce(_customer_name,''),'[<>]','','g'),'')),100);
  _phone:=nullif(regexp_replace(coalesce(_customer_phone,''),'[^0-9]','','g'),'');
  IF _phone IS NOT NULL AND (length(_phone)<10 OR length(_phone)>15) THEN RAISE EXCEPTION 'INVALID_PHONE'; END IF;
  _method:=CASE WHEN _payment_method IN ('cash','pix','credit','debit') THEN _payment_method ELSE NULL END;
  _quote:=public.quote_order_items(_table.unit_id,_items,false,false);
  IF _method='cash' AND _change_for IS NOT NULL AND _change_for<(_quote->>'total')::numeric THEN RAISE EXCEPTION 'INVALID_CHANGE'; END IF;
  _session_id:=public.get_or_open_table_session(_table.id,NULL);
  INSERT INTO public.orders(unit_id,table_id,session_id,channel,status,total_price,customer_name,customer_phone,payment_method,change_for)
   VALUES(_table.unit_id,_table.id,_session_id,'table','pending',(_quote->>'total')::numeric,_name,_phone,_method,CASE WHEN _method='cash' THEN _change_for ELSE NULL END)
   RETURNING * INTO _order;
  PERFORM public.insert_quoted_order_items(_order.id,_quote->'items');
  UPDATE public.tables SET status='occupied' WHERE id=_table.id AND status='free';
  RETURN jsonb_build_object('order_id',_order.id,'order_number',_order.order_number,'session_id',_session_id,'total_price',_order.total_price,'tracking_token',_order.tracking_token);
END $function$;

-- Aplicar entitlement efetivo em pedidos WhatsApp
CREATE OR REPLACE FUNCTION public.create_whatsapp_order_atomic(
  _unit_id uuid,
  _items jsonb,
  _customer_name text,
  _customer_phone text,
  _notes text,
  _method payment_method,
  _change_for numeric,
  _delivery_address text DEFAULT NULL::text,
  _expected_total numeric DEFAULT NULL::numeric
)
RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE _quote jsonb; _order public.orders; _delivery boolean:=nullif(trim(coalesce(_delivery_address,'')),'') IS NOT NULL;
BEGIN
  IF NOT public.unit_has_active_subscription(_unit_id) THEN RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED' USING ERRCODE = '42501'; END IF;
  IF nullif(trim(coalesce(_customer_phone,'')),'') IS NULL OR nullif(trim(coalesce(_customer_name,'')),'') IS NULL OR _method IS NULL THEN RAISE EXCEPTION 'INVALID_CUSTOMER'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(_unit_id::text||':'||_customer_phone,0));
  SELECT * INTO _order FROM public.orders WHERE unit_id=_unit_id AND channel='whatsapp' AND customer_phone=_customer_phone AND status='pending' AND created_at>now()-interval '5 minutes' ORDER BY created_at DESC LIMIT 1;
  IF FOUND THEN RETURN jsonb_build_object('id',_order.id,'order_number',_order.order_number,'duplicate',true); END IF;
  _quote:=public.quote_order_items(_unit_id,_items,_delivery,true);
  IF _expected_total IS NOT NULL AND round(_expected_total,2)<> (_quote->>'total')::numeric THEN RAISE EXCEPTION 'PRICE_CHANGED'; END IF;
  IF _method='cash' AND _change_for IS NOT NULL AND _change_for<(_quote->>'total')::numeric THEN RAISE EXCEPTION 'INVALID_CHANGE'; END IF;
  INSERT INTO public.orders(unit_id,channel,status,total_price,customer_name,customer_phone,notes,payment_method,change_for,delivery_fee)
    VALUES(_unit_id,'whatsapp','pending',(_quote->>'total')::numeric,left(_customer_name,100),left(_customer_phone,25),left(_notes,500),_method::text,
    CASE WHEN _method='cash' THEN _change_for ELSE NULL END,(_quote->>'delivery_fee')::numeric) RETURNING * INTO _order;
  PERFORM public.insert_quoted_order_items(_order.id,_quote->'items');
  IF _delivery THEN INSERT INTO public.delivery_orders(order_id,address) VALUES(_order.id,left(trim(_delivery_address),500)); END IF;
  RETURN jsonb_build_object('id',_order.id,'order_number',_order.order_number,'total',_order.total_price,'quote',_quote,'tracking_token',_order.tracking_token,'duplicate',false);
END $function$;

-- Aplicar entitlement efetivo na abertura de novo caixa (fechamento/recebimento continuam liberados)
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
  IF NOT public.unit_has_active_subscription(_unit_id) THEN
    RAISE EXCEPTION 'SUBSCRIPTION_REQUIRED' USING ERRCODE = '42501';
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

-- 2) [P0-2 & P0-5] Fencing de tentativa no checkout Asaas e distinção de cancelamento remoto
ALTER TABLE public.owner_plans
  ADD COLUMN IF NOT EXISTS asaas_pending_attempt_status text,
  ADD COLUMN IF NOT EXISTS asaas_cancel_confirmed_at timestamptz;

-- 3) [P0-3] Unificar confirmação de Pix com order_payments de forma idempotente
CREATE OR REPLACE FUNCTION public.update_pix_transaction_status(_transaction_id uuid, _next_status text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _tx public.pix_transactions%ROWTYPE;
  _order public.orders%ROWTYPE;
  _receipt jsonb := NULL;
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
    IF _tx.status = _next_status THEN
      RETURN jsonb_build_object('ok', true, 'id', _tx.id, 'status', _tx.status, 'idempotent', true);
    END IF;
    RAISE EXCEPTION 'PIX_NOT_PENDING';
  END IF;

  IF _tx.amount IS NULL OR _tx.amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_PIX_AMOUNT';
  END IF;

  IF _tx.order_id IS NOT NULL THEN
    SELECT * INTO _order FROM public.orders WHERE id = _tx.order_id FOR UPDATE;
    IF NOT FOUND OR _order.unit_id <> _tx.unit_id THEN
      RAISE EXCEPTION 'PIX_ORDER_UNIT_MISMATCH';
    END IF;
    IF _next_status = 'confirmed' THEN
      IF _order.status = 'cancelled' THEN
        RAISE EXCEPTION 'ORDER_CANCELLED';
      END IF;
      IF _order.channel <> 'table' THEN
        IF abs(round(_tx.amount, 2) - round(_order.total_price, 2)) > 0.01 THEN
          RAISE EXCEPTION 'PIX_AMOUNT_MISMATCH';
        END IF;
        _receipt := public.confirm_order_receipt(_tx.order_id, 'pix'::public.payment_method);
      END IF;
    END IF;
  END IF;

  UPDATE public.pix_transactions
     SET status = _next_status,
         confirmed_at = CASE WHEN _next_status = 'confirmed' THEN COALESCE(confirmed_at, now()) ELSE confirmed_at END
   WHERE id = _tx.id;

  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, metadata)
  VALUES (
    CASE WHEN _next_status = 'confirmed' THEN 'Transação Pix confirmada' ELSE 'Transação Pix cancelada' END,
    'payment', _uid, _tx.unit_id, 'info',
    jsonb_build_object('pix_transaction_id', _tx.id, 'order_id', _tx.order_id, 'amount', _tx.amount, 'status', _next_status, 'receipt', _receipt)
  );

  RETURN jsonb_build_object('ok', true, 'id', _tx.id, 'status', _next_status, 'receipt', _receipt);
END;
$function$;

-- 4) [P0-4] add_cash_movement: permitir SOMENTE withdrawal e deposit na operação manual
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
  IF _type NOT IN ('withdrawal', 'deposit') THEN
    RAISE EXCEPTION 'INVALID_MOVEMENT_TYPE';
  END IF;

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

-- 5) [P1] add_inventory_movement: exigir cargo admin/manager NA unidade
CREATE OR REPLACE FUNCTION public.add_inventory_movement(
  _item_id uuid,
  _type inventory_movement_type,
  _quantity numeric,
  _notes text DEFAULT NULL::text,
  _created_by uuid DEFAULT NULL::uuid
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _previous_stock numeric;
  _new_stock numeric;
  _is_subtraction boolean;
  _unit uuid;
  _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501';
  END IF;
  IF _quantity IS NULL OR _quantity <= 0 OR _quantity > 1000000 THEN
    RAISE EXCEPTION 'INVALID_QUANTITY';
  END IF;
  SELECT current_stock, unit_id INTO _previous_stock, _unit
    FROM public.inventory_items WHERE id = _item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item de inventário não encontrado';
  END IF;
  IF NOT public.has_unit_role(_uid, _unit, 'admin', 'manager') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  _is_subtraction := _type IN ('sale', 'waste', 'transfer');
  IF _is_subtraction THEN
    _new_stock := _previous_stock - _quantity;
  ELSE
    _new_stock := _previous_stock + _quantity;
  END IF;
  INSERT INTO public.inventory_movements (inventory_item_id, type, quantity, previous_stock, new_stock, notes, created_by)
  VALUES (_item_id, _type, _quantity, _previous_stock, _new_stock, left(coalesce(_notes, ''), 500), _uid);
  UPDATE public.inventory_items SET current_stock = _new_stock, updated_at = now() WHERE id = _item_id;
END;
$function$;

-- 6) [P1] Permitir estorno legítimo completed -> cancelled APENAS via refund_and_cancel_order
CREATE OR REPLACE FUNCTION public.guard_direct_order_status()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $f$
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'CANCELLED_ORDER_TERMINAL';
  END IF;

  IF OLD.status = 'completed' THEN
    IF NEW.status = 'cancelled'
       AND current_user <> 'authenticated'
       AND current_setting('app.allow_refund_cancel', true) = 'true' THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'COMPLETED_ORDER_TERMINAL';
  END IF;

  IF OLD.status = 'delivered' AND NEW.status IN ('pending', 'preparing') THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION';
  END IF;

  IF current_user = 'authenticated'
     AND OLD.status IN ('pending','preparing') AND NEW.status IN ('delivered','completed')
     AND NOT public.has_unit_role(auth.uid(), OLD.unit_id, 'admin', 'manager') THEN
    RAISE EXCEPTION 'KITCHEN_STEP_REQUIRED';
  END IF;

  RETURN NEW;
END $f$;

CREATE OR REPLACE FUNCTION public.refund_and_cancel_order(_order_id uuid, _reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _uid uuid:=auth.uid(); _order public.orders; _p public.order_payments; _register uuid; _total numeric:=0;
BEGIN
 SELECT * INTO _order FROM public.orders WHERE id=_order_id FOR UPDATE;
 IF NOT FOUND OR NOT public.can_receive_order_payment(_uid,_order.unit_id) OR NOT
 (public.has_unit_role(_uid, _order.unit_id, 'admin') OR public.has_unit_role(_uid, _order.unit_id, 'manager') OR public.is_developer(_uid)
 OR EXISTS(SELECT 1 FROM public.user_units WHERE unit_id=_order.unit_id AND user_id=_uid AND role='admin')) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501'; END IF;
 IF _order.channel='table' THEN RAISE EXCEPTION 'USE_TABLE_BILL'; END IF;
 IF _order.status='cancelled' THEN RETURN jsonb_build_object('ok',true,'already_cancelled',true); END IF;
 IF length(trim(coalesce(_reason,'')))<5 THEN RAISE EXCEPTION 'REFUND_REASON_REQUIRED'; END IF;
 FOR _p IN SELECT * FROM public.order_payments WHERE order_id=_order_id AND confirmed_at IS NOT NULL AND refunded_at IS NULL FOR UPDATE LOOP
  IF _p.method='cash' THEN
   SELECT id INTO _register FROM public.cash_registers WHERE unit_id=_order.unit_id AND closed_at IS NULL ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;
   IF _register IS NULL THEN RAISE EXCEPTION 'CASH_REGISTER_CLOSED'; END IF;
   INSERT INTO public.cash_movements(cash_register_id,type,amount,description,created_by)
   VALUES(_register,'withdrawal',_p.amount,'Estorno confirmado do pedido #'||_order.order_number,_uid);
  END IF;
  UPDATE public.order_payments SET refunded_at=now() WHERE id=_p.id;
  _total:=_total+_p.amount;
 END LOOP;
 PERFORM set_config('app.allow_refund_cancel', 'true', true);
 UPDATE public.orders SET status='cancelled', updated_at=now() WHERE id=_order_id;
 PERFORM set_config('app.allow_refund_cancel', 'false', true);
 INSERT INTO public.admin_logs(action,category,user_id,unit_id,severity,metadata)
 VALUES('Estorno e cancelamento confirmados','payment',_uid,_order.unit_id,'warning',jsonb_build_object('order_id',_order_id,'amount',_total,'reason',left(_reason,200)));
 RETURN jsonb_build_object('ok',true,'amount',_total);
END $function$;

-- 7) [P1] reset_unit_data: proteger também histórico de caixa (cash_registers / cash_movements)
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
    OR EXISTS (
      SELECT 1 FROM public.cash_registers cr
      WHERE cr.unit_id = _unit_id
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
