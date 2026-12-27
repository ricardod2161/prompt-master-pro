BEGIN;
-- Commercial audit follow-up: preserve receipts and return real aggregate metrics.
CREATE OR REPLACE FUNCTION public.delete_order_cascade(_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $function$
DECLARE _uid uuid:=auth.uid(); _order public.orders;
BEGIN
 IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
 SELECT * INTO _order FROM public.orders WHERE id=_order_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_FOUND'; END IF;
 IF NOT public.has_unit_access(_uid,_order.unit_id) OR NOT
 (public.has_role(_uid,'admin') OR public.has_role(_uid,'manager') OR public.is_developer(_uid))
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
REVOKE ALL ON FUNCTION public.delete_order_cascade(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.delete_order_cascade(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_commercial_metrics()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $function$
DECLARE _uid uuid:=auth.uid(); _receipt_total numeric; _plan_counts jsonb; _extras integer; _manual integer; _trials integer;
BEGIN
 IF _uid IS NULL OR NOT public.is_developer(_uid) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 SELECT COALESCE((SELECT sum(p.amount) FROM public.order_payments p
   JOIN public.orders o ON o.id=p.order_id
   WHERE p.confirmed_at IS NOT NULL AND p.refunded_at IS NULL AND o.status<>'cancelled' AND o.channel<>'table'),0)
 + COALESCE((SELECT sum(amount) FROM public.bill_payments WHERE status='confirmed' AND confirmed_at IS NOT NULL),0)
 INTO _receipt_total;
 SELECT jsonb_build_object(
  'starter',count(*) FILTER(WHERE tier='starter'),
  'pro',count(*) FILTER(WHERE tier='pro'),
  'enterprise',count(*) FILTER(WHERE tier='enterprise')),
  COALESCE(sum(extra_units),0) INTO _plan_counts,_extras
 FROM public.owner_plans WHERE status='active' AND nullif(stripe_subscription_id,'') IS NOT NULL;
 SELECT count(*) FILTER(WHERE status='active' AND nullif(stripe_subscription_id,'') IS NULL),
 count(*) FILTER(WHERE status='trialing') INTO _manual,_trials FROM public.owner_plans;
 RETURN jsonb_build_object(
 'totalUsers',(SELECT count(*) FROM public.profiles),
 'totalUnits',(SELECT count(*) FROM public.units),
 'totalOrders',(SELECT count(*) FROM public.orders),
 'totalRevenue',_receipt_total,'subscriptionsByTier',_plan_counts,
 'manualActivePlans',_manual,'trialPlans',_trials,'extraUnits',_extras,
 'recentOrders',(SELECT count(*) FROM public.orders WHERE created_at>now()-interval '24 hours'));
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_commercial_metrics() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_commercial_metrics() TO authenticated;
COMMIT;
