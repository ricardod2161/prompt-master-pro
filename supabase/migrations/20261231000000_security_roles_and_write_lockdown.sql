-- =============================================================================
-- P0/P1: papéis por unidade, carteira de IA só para developer,
-- créditos somente leitura e fim da escrita direta em pedidos/mesas.
-- =============================================================================
BEGIN;

-- 1) Dono e papel por unidade -------------------------------------------------
-- Dono = membro 'admin' (global) mais antigo da unidade, ignorando developers.
WITH donos AS (
  SELECT DISTINCT ON (uu.unit_id) uu.id
  FROM public.user_units uu
  JOIN public.user_roles r ON r.user_id = uu.user_id AND r.role = 'admin'
  WHERE NOT public.is_developer(uu.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.user_units o WHERE o.unit_id = uu.unit_id AND o.is_owner)
  ORDER BY uu.unit_id, uu.created_at, uu.id
)
UPDATE public.user_units uu SET is_owner = true, role = 'admin'
FROM donos WHERE uu.id = donos.id;

-- Sem papel definido na unidade, o papel global só vale para quem tem UMA unidade.
CREATE OR REPLACE FUNCTION public.has_unit_role(_user_id uuid, _unit_id uuid, VARIADIC _roles public.app_role[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT public.is_developer(_user_id) OR EXISTS (
    SELECT 1 FROM public.user_units uu
    WHERE uu.user_id = _user_id AND uu.unit_id = _unit_id
      AND (
        uu.role = ANY(_roles)
        OR (uu.role IS NULL
            AND (SELECT count(*) FROM public.user_units c WHERE c.user_id = _user_id) = 1
            AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _user_id AND r.role = ANY(_roles)))
      )
  )
$f$;
REVOKE ALL ON FUNCTION public.has_unit_role(uuid, uuid, public.app_role[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_unit_role(uuid, uuid, public.app_role[]) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.create_unit_with_owner(_name text, _address text DEFAULT NULL, _phone text DEFAULT NULL, _cnpj text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE _unit_id uuid; _user_id uuid := auth.uid(); _count int; _confirmed timestamptz;
BEGIN
  IF _user_id IS NULL THEN RAISE EXCEPTION 'Usuário não autenticado'; END IF;
  SELECT email_confirmed_at INTO _confirmed FROM auth.users WHERE id = _user_id;
  IF _confirmed IS NULL THEN RAISE EXCEPTION 'Confirme seu e-mail antes de criar uma unidade'; END IF;
  IF _name IS NULL OR length(trim(_name)) < 2 THEN RAISE EXCEPTION 'Nome da unidade inválido'; END IF;
  SELECT count(*) INTO _count FROM public.user_units WHERE user_id = _user_id;
  INSERT INTO public.units (name, address, phone, cnpj)
  VALUES (trim(_name), _address, _phone, _cnpj) RETURNING id INTO _unit_id;
  INSERT INTO public.user_units (user_id, unit_id, is_default, role, is_owner)
  VALUES (_user_id, _unit_id, _count = 0, 'admin', NOT public.is_developer(_user_id));
  IF _count = 0 THEN
    INSERT INTO public.user_roles (user_id, role) VALUES (_user_id, 'admin')
    ON CONFLICT (user_id, role) DO NOTHING;
  END IF;
  RETURN _unit_id;
END $f$;

-- 2) Funções que passam a exigir o papel NA unidade ----------------------------
CREATE OR REPLACE FUNCTION public.can_receive_order_payment(_uid uuid, _unit_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
 SELECT _uid IS NOT NULL AND public.has_unit_access(_uid,_unit_id) AND
 (public.has_unit_role(_uid, _unit_id, 'admin') OR public.has_unit_role(_uid, _unit_id, 'manager') OR public.has_unit_role(_uid, _unit_id, 'cashier') OR public.is_developer(_uid)
 OR EXISTS(SELECT 1 FROM public.user_units WHERE user_id=_uid AND unit_id=_unit_id AND role='admin'))
$function$;

CREATE OR REPLACE FUNCTION public.delete_order_cascade(_order_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid:=auth.uid(); _order public.orders;
BEGIN
 IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
 SELECT * INTO _order FROM public.orders WHERE id=_order_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;
 IF NOT public.has_unit_access(_uid,_order.unit_id) OR NOT
 (public.has_unit_role(_uid, _order.unit_id, 'admin') OR public.has_unit_role(_uid, _order.unit_id, 'manager') OR public.is_developer(_uid))
 THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF _order.status IS DISTINCT FROM 'cancelled' OR _order.channel='table'
 OR EXISTS(SELECT 1 FROM public.order_payments WHERE order_id=_order_id
    AND (confirmed_at IS NOT NULL OR refunded_at IS NOT NULL OR stripe_session_id IS NOT NULL))
 OR EXISTS(SELECT 1 FROM public.pix_transactions WHERE order_id=_order_id AND status IN ('confirmed','approved','paid'))
 THEN RAISE EXCEPTION 'ORDER_HISTORY_PROTECTED'; END IF;
 DELETE FROM public.order_items WHERE order_id=_order_id;
 DELETE FROM public.order_payments WHERE order_id=_order_id;
 DELETE FROM public.delivery_orders WHERE order_id=_order_id;
 DELETE FROM public.pix_transactions WHERE order_id=_order_id;
 DELETE FROM public.orders WHERE id=_order_id;
 INSERT INTO public.admin_logs(action,category,user_id,unit_id,severity,metadata)
 VALUES('Pedido cancelado sem recebimento excluído','order',_uid,_order.unit_id,'warning',jsonb_build_object('order_id',_order_id));
END;
$function$;

CREATE OR REPLACE FUNCTION public.deliver_ready_table_orders(_table_id uuid, _session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _tbl public.tables%ROWTYPE;
  _sess public.table_sessions%ROWTYPE;
  _delivered integer := 0;
  _in_kitchen integer := 0;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO _tbl FROM public.tables WHERE id = _table_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TABLE_NOT_FOUND';
  END IF;

  IF NOT public.has_unit_access(_uid, _tbl.unit_id) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.has_unit_role(_uid, _tbl.unit_id, 'admin')
    OR public.has_unit_role(_uid, _tbl.unit_id, 'manager')
    OR public.has_unit_role(_uid, _tbl.unit_id, 'cashier')
    OR public.has_unit_role(_uid, _tbl.unit_id, 'waiter')
    OR public.is_developer(_uid)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO _sess
  FROM public.table_sessions
  WHERE id = _session_id AND table_id = _table_id AND status = 'open'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_OPEN';
  END IF;

  UPDATE public.orders
  SET status = 'delivered', updated_at = now()
  WHERE session_id = _session_id
    AND table_id = _table_id
    AND unit_id = _tbl.unit_id
    AND status = 'ready';

  GET DIAGNOSTICS _delivered = ROW_COUNT;

  SELECT count(*)::integer INTO _in_kitchen
  FROM public.orders
  WHERE session_id = _session_id
    AND table_id = _table_id
    AND unit_id = _tbl.unit_id
    AND status IN ('pending', 'preparing');

  RETURN jsonb_build_object(
    'ok', _delivered > 0,
    'delivered_count', _delivered,
    'still_in_kitchen', _in_kitchen,
    'reason', CASE
      WHEN _delivered > 0 THEN 'DELIVERED'
      WHEN _in_kitchen > 0 THEN 'ORDERS_IN_KITCHEN'
      ELSE 'NO_READY_ORDERS'
    END
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.force_close_table_session(_table_id uuid, _reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _t public.tables;
  _sid uuid;
  _cancelled_orders int := 0;
  _cancelled_payments int := 0;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF _reason IS NULL OR length(btrim(_reason)) < 5 THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;
  SELECT * INTO _t FROM public.tables WHERE id = _table_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TABLE_NOT_FOUND'; END IF;
  IF NOT public.has_unit_access(_uid, _t.unit_id) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501'; END IF;
  IF NOT (public.has_unit_role(_uid, _t.unit_id, 'admin') OR public.has_unit_role(_uid, _t.unit_id, 'manager') OR public.is_developer(_uid)) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT id INTO _sid FROM public.table_sessions WHERE table_id = _table_id AND status = 'open' FOR UPDATE;
  IF _sid IS NOT NULL THEN
    UPDATE public.orders SET status = 'cancelled' WHERE session_id = _sid AND status IN ('pending','preparing','ready','delivered');
    GET DIAGNOSTICS _cancelled_orders = ROW_COUNT;
    UPDATE public.bill_payments SET status = 'cancelled', confirmed_by = _uid, confirmed_at = now() WHERE session_id = _sid AND status = 'pending';
    GET DIAGNOSTICS _cancelled_payments = ROW_COUNT;
    UPDATE public.table_sessions SET status = 'closed', closed_at = now(), closed_by = _uid WHERE id = _sid;
  END IF;
  UPDATE public.tables SET status = 'free' WHERE id = _table_id;
  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, description, metadata)
  VALUES ('Conta da mesa cancelada administrativamente', 'tables', _uid, _t.unit_id, 'warning', _reason,
    jsonb_build_object('table_id', _table_id, 'session_id', _sid, 'cancelled_orders', _cancelled_orders, 'cancelled_payments', _cancelled_payments));
  RETURN jsonb_build_object('ok', true, 'session_id', _sid, 'cancelled_orders', _cancelled_orders, 'cancelled_payments', _cancelled_payments);
END;
$function$;

CREATE OR REPLACE FUNCTION public.refund_and_cancel_order(_order_id uuid, _reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid:=auth.uid(); _order public.orders; _p public.order_payments; _register uuid; _total numeric:=0;
BEGIN
 SELECT * INTO _order FROM public.orders WHERE id=_order_id FOR UPDATE;
 IF NOT FOUND OR NOT public.can_receive_order_payment(_uid,_order.unit_id) OR NOT
 (public.has_unit_role(_uid, _order.unit_id, 'admin') OR public.has_unit_role(_uid, _order.unit_id, 'manager') OR public.is_developer(_uid)
 OR EXISTS(SELECT 1 FROM public.user_units WHERE unit_id=_order.unit_id AND user_id=_uid AND role='admin')) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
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
 UPDATE public.orders SET status='cancelled' WHERE id=_order_id;
 INSERT INTO public.admin_logs(action,category,user_id,unit_id,severity,metadata)
 VALUES('Estorno e cancelamento confirmados','payment',_uid,_order.unit_id,'warning',jsonb_build_object('order_id',_order_id,'amount',_total,'reason',left(_reason,200)));
 RETURN jsonb_build_object('ok',true,'amount',_total);
END $function$;

CREATE OR REPLACE FUNCTION public.remove_or_archive_table(_table_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _tbl public.tables%ROWTYPE;
  _has_history boolean := false;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO _tbl FROM public.tables WHERE id = _table_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TABLE_NOT_FOUND';
  END IF;

  IF NOT public.has_unit_access(_uid, _tbl.unit_id) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.has_unit_role(_uid, _tbl.unit_id, 'admin')
    OR public.has_unit_role(_uid, _tbl.unit_id, 'manager')
    OR public.is_developer(_uid)
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF _tbl.archived_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'action', 'already_archived', 'table_id', _table_id);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.table_sessions
    WHERE table_id = _table_id AND status = 'open'
  ) THEN
    RAISE EXCEPTION 'TABLE_HAS_OPEN_BILL';
  END IF;

  SELECT (
    EXISTS (SELECT 1 FROM public.table_sessions WHERE table_id = _table_id)
    OR EXISTS (SELECT 1 FROM public.orders WHERE table_id = _table_id)
    OR EXISTS (SELECT 1 FROM public.bill_payments WHERE table_id = _table_id)
    OR EXISTS (SELECT 1 FROM public.pix_transactions WHERE table_id = _table_id)
  ) INTO _has_history;

  IF _has_history THEN
    UPDATE public.tables
    SET archived_at = now(),
        status = 'free',
        public_token = replace(gen_random_uuid()::text, '-', ''),
        updated_at = now()
    WHERE id = _table_id;

    RETURN jsonb_build_object('ok', true, 'action', 'archived', 'table_id', _table_id);
  END IF;

  DELETE FROM public.tables WHERE id = _table_id;
  RETURN jsonb_build_object('ok', true, 'action', 'deleted', 'table_id', _table_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.reset_order_counter(_unit_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF NOT public.has_unit_access(_uid, _unit_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF NOT (public.has_unit_role(_uid, _unit_id, 'admin') OR public.is_developer(_uid)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- The order_number sequence is global; restarting it would affect every unit.
  -- Numbering therefore stays monotonically increasing and only the audit entry is written.
  INSERT INTO public.admin_logs (action, category, user_id, unit_id, severity, description, metadata)
  VALUES ('Solicitação de reset do contador de pedidos', 'system', _uid, _unit_id, 'warning',
          'Sequência global preservada; numeração permanece crescente.',
          jsonb_build_object('unit_id', _unit_id, 'at', now()));
END; $function$;

CREATE OR REPLACE FUNCTION public.reset_unit_data(_unit_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF NOT public.has_unit_access(_uid, _unit_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF NOT (public.has_unit_role(_uid, _unit_id, 'admin') OR public.is_developer(_uid)) THEN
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
END; $function$;

-- 3) Policies por unidade ------------------------------------------------------
ALTER POLICY "Admins can update units" ON public.units
  USING (public.has_unit_role((SELECT auth.uid()), id, 'admin'));
ALTER POLICY "Managers can view whatsapp settings" ON public.whatsapp_settings
  USING (public.has_unit_role((SELECT auth.uid()), unit_id, 'admin', 'manager'));
ALTER POLICY "Managers can insert whatsapp settings" ON public.whatsapp_settings
  WITH CHECK (public.has_unit_role((SELECT auth.uid()), unit_id, 'admin', 'manager'));
ALTER POLICY "Managers can update whatsapp settings" ON public.whatsapp_settings
  USING (public.has_unit_role((SELECT auth.uid()), unit_id, 'admin', 'manager'));
ALTER POLICY "Financial users can view cash registers" ON public.cash_registers
  USING (public.has_unit_role((SELECT auth.uid()), unit_id, 'admin', 'manager', 'cashier'));
ALTER POLICY "Financial users can insert cash registers" ON public.cash_registers
  WITH CHECK (public.has_unit_role((SELECT auth.uid()), unit_id, 'admin', 'manager', 'cashier'));
ALTER POLICY "Financial users can update cash registers" ON public.cash_registers
  USING (public.has_unit_role((SELECT auth.uid()), unit_id, 'admin', 'manager', 'cashier'));
ALTER POLICY "Financial users can view cash movements" ON public.cash_movements
  USING (EXISTS (SELECT 1 FROM public.cash_registers cr WHERE cr.id = cash_movements.cash_register_id AND public.has_unit_role((SELECT auth.uid()), cr.unit_id, 'admin', 'manager', 'cashier')));
ALTER POLICY "Financial users can insert cash movements" ON public.cash_movements
  WITH CHECK (EXISTS (SELECT 1 FROM public.cash_registers cr WHERE cr.id = cash_movements.cash_register_id AND public.has_unit_role((SELECT auth.uid()), cr.unit_id, 'admin', 'manager', 'cashier')));
ALTER POLICY "Financial users can view payments" ON public.order_payments
  USING (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_payments.order_id AND public.has_unit_role((SELECT auth.uid()), o.unit_id, 'admin', 'manager', 'cashier')));
ALTER POLICY "Financial users can insert payments" ON public.order_payments
  WITH CHECK (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_payments.order_id AND public.has_unit_role((SELECT auth.uid()), o.unit_id, 'admin', 'manager', 'cashier')));
ALTER POLICY "Staff can insert tables" ON public.tables
  WITH CHECK (public.has_unit_role((SELECT auth.uid()), unit_id, 'admin', 'manager'));

-- 4) Carteira de IA é da plataforma: somente developer --------------------------
CREATE OR REPLACE FUNCTION public.ai_credit_adjust(_system_slug text, _amount numeric, _reason text DEFAULT 'admin adjust'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _sys public.ai_systems;
  _actor uuid := auth.uid();
  _saldo_antes numeric;
  _saldo_depois numeric;
  _delta numeric;
BEGIN
  IF _actor IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF NOT public.is_developer(_actor) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT * INTO _sys FROM public.ai_systems WHERE slug = _system_slug;
  IF NOT FOUND THEN RAISE EXCEPTION 'AI_SYSTEM_NOT_FOUND'; END IF;

  SELECT available_credits INTO _saldo_antes
    FROM public.ai_system_wallets WHERE system_id = _sys.id FOR UPDATE;

  UPDATE public.ai_system_wallets
     SET available_credits = GREATEST(0, available_credits + _amount), updated_at = now()
   WHERE system_id = _sys.id
   RETURNING available_credits INTO _saldo_depois;

  _delta := _saldo_depois - _saldo_antes;

  INSERT INTO public.ai_system_transactions (system_id, user_id, type, amount, metadata)
  VALUES (_sys.id, _actor, 'admin_adjust'::public.ai_transaction_type, _delta,
          jsonb_build_object('reason', _reason, 'requested', _amount, 'applied', _delta));

  INSERT INTO public.admin_logs (action, category, user_id, severity, metadata)
  VALUES ('Ajuste de créditos IA: '||_system_slug||' ('||_delta||')', 'ai', _actor, 'info',
          jsonb_build_object('system', _system_slug, 'requested', _amount, 'applied', _delta, 'reason', _reason));

  RETURN jsonb_build_object('ok', true, 'requested', _amount, 'applied', _delta,
                            'previous', _saldo_antes, 'current', _saldo_depois);
END; $function$
;

CREATE OR REPLACE FUNCTION public.ai_system_set_status(_system_slug text, _status ai_system_status)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _actor uuid := auth.uid();
BEGIN
  IF _actor IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF NOT public.is_developer(_actor) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  UPDATE public.ai_systems SET status = _status, updated_at = now() WHERE slug = _system_slug;
  INSERT INTO public.admin_logs (action, category, user_id, severity)
  VALUES ('Sistema IA '||_system_slug||' -> '||_status::text, 'ai', _actor, 'warning');
END; $function$
;

CREATE OR REPLACE FUNCTION public.ai_system_update_limits(_system_slug text, _daily numeric DEFAULT NULL::numeric, _monthly numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _actor uuid := auth.uid(); _sys_id uuid;
BEGIN
  IF _actor IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF NOT public.is_developer(_actor) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  SELECT id INTO _sys_id FROM public.ai_systems WHERE slug=_system_slug;
  IF _sys_id IS NULL THEN RAISE EXCEPTION 'AI_SYSTEM_NOT_FOUND'; END IF;
  UPDATE public.ai_system_wallets
     SET daily_limit = _daily, monthly_limit = _monthly, updated_at = now()
   WHERE system_id = _sys_id;
END; $function$
;

ALTER POLICY "Admins and developers can view AI logs" ON public.ai_provider_logs USING (public.is_developer((SELECT auth.uid())));
ALTER POLICY "Admins/devs read ai_systems" ON public.ai_systems USING (public.is_developer((SELECT auth.uid())));
ALTER POLICY "Admins/devs read wallets" ON public.ai_system_wallets USING (public.is_developer((SELECT auth.uid())));
ALTER POLICY "Admins/devs read tx" ON public.ai_system_transactions USING (public.is_developer((SELECT auth.uid())));
ALTER POLICY ai_model_pricing_admin_write ON public.ai_model_pricing
  USING (public.is_developer((SELECT auth.uid()))) WITH CHECK (public.is_developer((SELECT auth.uid())));

-- 5) Créditos de marketing: o navegador só lê ----------------------------------
DROP POLICY IF EXISTS "Users can update credits for their units" ON public.marketing_credits;
DROP POLICY IF EXISTS "Users can insert credits for their units" ON public.marketing_credits;
DROP POLICY IF EXISTS "Users can insert credit transactions for their units" ON public.credit_transactions;
REVOKE INSERT, UPDATE, DELETE ON public.marketing_credits, public.credit_transactions FROM anon, authenticated;

-- 6) Pedidos, itens e mesas: só as colunas que o app realmente grava -----------
REVOKE INSERT, UPDATE ON public.orders, public.order_items FROM anon, authenticated;
GRANT UPDATE (status, updated_at) ON public.orders TO authenticated;
GRANT UPDATE (kitchen_status, updated_at) ON public.order_items TO authenticated;
REVOKE UPDATE, DELETE ON public.tables FROM anon, authenticated;
GRANT UPDATE (qr_code, capacity, updated_at) ON public.tables TO authenticated;

-- SECURITY INVOKER de propósito: dentro das RPCs current_user é o dono da função.
CREATE OR REPLACE FUNCTION public.guard_direct_order_status()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $f$
BEGIN
  IF current_user = 'authenticated'
     AND OLD.status IN ('pending','preparing') AND NEW.status IN ('delivered','completed')
     AND NOT public.has_unit_role(auth.uid(), OLD.unit_id, 'admin', 'manager') THEN
    RAISE EXCEPTION 'KITCHEN_STEP_REQUIRED';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_guard_direct_order_status ON public.orders;
CREATE TRIGGER trg_guard_direct_order_status BEFORE UPDATE OF status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.guard_direct_order_status();

CREATE OR REPLACE FUNCTION public.guard_archived_table_status()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $f$
BEGIN
  IF OLD.archived_at IS NOT NULL AND NEW.status IS DISTINCT FROM 'free' THEN
    RAISE EXCEPTION 'TABLE_ARCHIVED';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_guard_archived_table_status ON public.tables;
CREATE TRIGGER trg_guard_archived_table_status BEFORE UPDATE OF status ON public.tables
  FOR EACH ROW EXECUTE FUNCTION public.guard_archived_table_status();

-- 7) Quem pode gastar IA da plataforma por ferramentas do painel ----------------
CREATE OR REPLACE FUNCTION public.can_use_ai_tools(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT public.is_developer(_user_id) OR EXISTS (
    SELECT 1 FROM public.user_units uu
    WHERE uu.user_id = _user_id AND public.has_unit_role(_user_id, uu.unit_id, 'admin', 'manager'))
$f$;
REVOKE ALL ON FUNCTION public.can_use_ai_tools(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_use_ai_tools(uuid) TO service_role;

COMMIT;
