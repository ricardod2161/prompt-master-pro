BEGIN;
-- Additive migration: preserve existing orders and payment records.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_fee numeric(12,2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0);
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS half_product_ids uuid[];
ALTER TABLE public.order_payments ADD COLUMN IF NOT EXISTS refunded_at timestamptz;
ALTER TABLE public.order_payments ADD COLUMN IF NOT EXISTS confirmed_at timestamptz DEFAULT now();
-- Preserve original receipt timestamps, then flag legacy pending WhatsApp intents for operator review.
UPDATE public.order_payments SET confirmed_at=created_at WHERE confirmed_at IS NOT NULL AND confirmed_at>created_at;
UPDATE public.order_payments op SET confirmed_at=NULL
 FROM public.orders o WHERE o.id=op.order_id AND o.channel='whatsapp' AND o.status='pending'
 AND o.payment_method IS NULL AND op.stripe_session_id IS NULL
 AND abs(extract(epoch from (op.created_at-o.created_at)))<120;
UPDATE public.orders o SET payment_method=p.method::text
 FROM (SELECT DISTINCT ON (order_id) order_id,method FROM public.order_payments WHERE confirmed_at IS NULL ORDER BY order_id,created_at DESC) p
 WHERE o.id=p.order_id AND o.payment_method IS NULL;
ALTER TABLE public.cash_movements ADD COLUMN IF NOT EXISTS order_payment_id uuid REFERENCES public.order_payments(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cash_movement_order_payment_once ON public.cash_movements(order_payment_id) WHERE order_payment_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.pizza_size_key(_name text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public
AS $$ SELECT trim(regexp_replace(lower(translate(split_part(coalesce(_name,''), ':', 1),'ÁÀÂÃÉÊÍÓÔÕÚÜÇáàâãéêíóôõúüç','AAAAEEIOOOUUCaaaaeeiooouuc')), '\s*\(.*\)\s*$', '')) $$;

-- All order channels use the same authoritative item price. Never accept payment amounts from customers.
CREATE OR REPLACE FUNCTION public.resolve_order_item(_unit_id uuid, _item jsonb, _delivery boolean, _allow_variable boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  p public.products; a public.products; b public.products;
  v public.product_variations; va public.product_variations; vb public.product_variations;
  _qty numeric; _price numeric; _av numeric; _bv numeric; _rule text; _size text; _label text;
  _ids uuid[]; _notes text; _flavor_a text; _flavor_b text; _preset_price numeric;
BEGIN
  IF jsonb_typeof(_item) <> 'object' THEN RAISE EXCEPTION 'INVALID_ITEMS'; END IF;
  _qty := coalesce((_item->>'quantity')::numeric,0);
  IF _qty <> trunc(_qty) OR _qty < 1 OR _qty > 99 THEN RAISE EXCEPTION 'INVALID_QUANTITY'; END IF;
  SELECT * INTO p FROM public.products WHERE id=(_item->>'product_id')::uuid AND unit_id=_unit_id AND available=true;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCT_UNAVAILABLE'; END IF;
  _notes := left(nullif(trim(coalesce(_item->>'notes','')),''),200);
  IF _item->'half_variation_ids' IS NOT NULL AND jsonb_typeof(_item->'half_variation_ids') <> 'null' THEN
    IF lower(trim(p.name)) <> 'pizza meio a meio' OR jsonb_typeof(_item->'half_variation_ids') <> 'array'
      OR jsonb_array_length(_item->'half_variation_ids') <> 2 THEN RAISE EXCEPTION 'INVALID_HALF'; END IF;
    SELECT * INTO va FROM public.product_variations WHERE id=(_item->'half_variation_ids'->>0)::uuid AND available=true;
    SELECT * INTO vb FROM public.product_variations WHERE id=(_item->'half_variation_ids'->>1)::uuid AND available=true;
    IF va.id IS NULL OR vb.id IS NULL OR va.product_id=vb.product_id THEN RAISE EXCEPTION 'INVALID_HALF'; END IF;
    SELECT * INTO a FROM public.products WHERE id=va.product_id AND unit_id=_unit_id AND available=true AND id<>p.id;
    SELECT * INTO b FROM public.products WHERE id=vb.product_id AND unit_id=_unit_id AND available=true AND id<>p.id;
    IF a.id IS NULL OR b.id IS NULL OR NOT(lower(a.name) LIKE 'pizza %' OR EXISTS(SELECT 1 FROM public.categories c WHERE c.id=a.category_id AND lower(c.name) LIKE '%pizza%'))
      OR NOT(lower(b.name) LIKE 'pizza %' OR EXISTS(SELECT 1 FROM public.categories c WHERE c.id=b.category_id AND lower(c.name) LIKE '%pizza%')) THEN
      RAISE EXCEPTION 'INVALID_HALF';
    END IF;
    _size:=public.pizza_size_key(va.name);
    IF _size='' OR _size<>public.pizza_size_key(vb.name)
      OR NOT EXISTS(SELECT 1 FROM public.product_variations pv WHERE pv.product_id=p.id AND pv.available AND public.pizza_size_key(pv.name)=_size) THEN
      RAISE EXCEPTION 'VARIATION_UNAVAILABLE';
    END IF;
    IF (SELECT count(*) FROM public.product_variations pv WHERE pv.product_id=a.id AND pv.available AND public.pizza_size_key(pv.name)=_size)<>1
      OR (SELECT count(*) FROM public.product_variations pv WHERE pv.product_id=b.id AND pv.available AND public.pizza_size_key(pv.name)=_size)<>1 THEN RAISE EXCEPTION 'VARIATION_UNAVAILABLE'; END IF;
    SELECT coalesce(pizza_half_price_rule,'predefined') INTO _rule FROM public.unit_settings WHERE unit_id=_unit_id;
    _flavor_a:=regexp_replace(a.name,'^pizza\s+(de\s+)?','','i');
    _flavor_b:=regexp_replace(b.name,'^pizza\s+(de\s+)?','','i');
    _av:=CASE WHEN _delivery THEN coalesce(va.delivery_price,va.price) ELSE va.price END;
    _bv:=CASE WHEN _delivery THEN coalesce(vb.delivery_price,vb.price) ELSE vb.price END;
    IF _av IS NULL OR _bv IS NULL OR _av<=0 OR _bv<=0 THEN RAISE EXCEPTION 'INVALID_PRICE'; END IF;
    IF _rule='average' THEN _price:=round((_av+_bv)/2,2);
    ELSIF _rule='highest' THEN _price:=greatest(_av,_bv);
    ELSE
      SELECT CASE WHEN _delivery THEN coalesce(pv.delivery_price,pv.price) ELSE pv.price END INTO _preset_price
        FROM public.product_variations pv WHERE pv.product_id=p.id AND pv.available AND public.pizza_size_key(pv.name)=_size
        AND (lower(trim(split_part(pv.name,':',2)))=lower(_flavor_a||' + '||_flavor_b)
          OR lower(trim(split_part(pv.name,':',2)))=lower(_flavor_b||' + '||_flavor_a)) LIMIT 1;
      IF _preset_price IS NULL THEN RAISE EXCEPTION 'INVALID_HALF'; END IF;
      _price:=_preset_price;
    END IF;
    _label:=va.name||': '||_flavor_a||' + '||_flavor_b;
    _ids:=ARRAY[a.id,b.id];
  ELSE
    IF lower(trim(p.name))='pizza meio a meio' AND EXISTS(SELECT 1 FROM public.unit_settings WHERE unit_id=_unit_id AND pizza_half_price_rule IN ('average','highest')) THEN
      RAISE EXCEPTION 'SELECT_HALF_FLAVORS';
    END IF;
    IF nullif(_item->>'variation_id','') IS NOT NULL THEN
      SELECT * INTO v FROM public.product_variations WHERE id=(_item->>'variation_id')::uuid AND product_id=p.id AND available=true;
      IF NOT FOUND THEN RAISE EXCEPTION 'VARIATION_UNAVAILABLE'; END IF;
    ELSIF EXISTS(SELECT 1 FROM public.product_variations WHERE product_id=p.id) THEN
      RAISE EXCEPTION 'VARIATION_REQUIRED';
    END IF;
    IF v.id IS NOT NULL THEN
      _price:=CASE WHEN _delivery THEN coalesce(v.delivery_price,v.price) ELSE v.price END;
      _label:=v.name;
    ELSIF p.is_variable_price THEN
      IF NOT _allow_variable THEN RAISE EXCEPTION 'VARIABLE_PRICE_NOT_ALLOWED'; END IF;
      _price:=coalesce((_item->>'unit_price')::numeric,0);
      IF _price<greatest(coalesce(p.min_price,0.01),0.01) OR _price>least(coalesce(p.max_price,100000),100000) THEN RAISE EXCEPTION 'INVALID_VARIABLE_PRICE'; END IF;
    ELSE _price:=CASE WHEN _delivery THEN coalesce(p.delivery_price,p.price) ELSE p.price END;
    END IF;
  END IF;
  IF _price IS NULL OR _price<0 OR _price>100000 THEN RAISE EXCEPTION 'INVALID_PRICE'; END IF;
  RETURN jsonb_build_object('product_id',p.id,'product_name',p.name,'variation_name',_label,'half_product_ids',to_jsonb(_ids),
    'quantity',_qty::int,'unit_price',round(_price,2),'total_price',round(round(_price,2)*_qty,2),'notes',_notes);
END $$;

CREATE OR REPLACE FUNCTION public.quote_order_items(_unit_id uuid,_items jsonb,_delivery boolean DEFAULT false,_allow_variable boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE _item jsonb; _resolved jsonb; _lines jsonb:='[]'; _subtotal numeric:=0; _fee numeric:=0; _settings public.unit_settings;
BEGIN
  IF _items IS NULL OR jsonb_typeof(_items)<>'array' OR jsonb_array_length(_items)<1 OR jsonb_array_length(_items)>100 THEN RAISE EXCEPTION 'INVALID_ITEMS'; END IF;
  FOR _item IN SELECT value FROM jsonb_array_elements(_items) LOOP
    _resolved:=public.resolve_order_item(_unit_id,_item,_delivery,_allow_variable);
    _lines:=_lines||jsonb_build_array(_resolved); _subtotal:=_subtotal+(_resolved->>'total_price')::numeric;
  END LOOP;
  IF _subtotal<=0 THEN RAISE EXCEPTION 'INVALID_TOTAL'; END IF;
  IF _delivery THEN
    SELECT * INTO _settings FROM public.unit_settings WHERE unit_id=_unit_id;
    IF _settings.delivery_enabled IS DISTINCT FROM true THEN RAISE EXCEPTION 'DELIVERY_DISABLED'; END IF;
    IF _subtotal<coalesce(_settings.min_delivery_order,0) THEN RAISE EXCEPTION 'DELIVERY_MINIMUM:%',_settings.min_delivery_order; END IF;
    _fee:=round(greatest(coalesce(_settings.delivery_fee,0),0),2);
  END IF;
  RETURN jsonb_build_object('items',_lines,'subtotal',_subtotal,'delivery_fee',_fee,'total',_subtotal+_fee);
END $$;

CREATE OR REPLACE FUNCTION public.insert_quoted_order_items(_order_id uuid,_lines jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=public AS $$
DECLARE _line jsonb;
BEGIN
  FOR _line IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    INSERT INTO public.order_items(order_id,product_id,product_name,variation_name,quantity,unit_price,total_price,notes,half_product_ids)
      VALUES (_order_id,(_line->>'product_id')::uuid,_line->>'product_name',_line->>'variation_name',(_line->>'quantity')::int,
        (_line->>'unit_price')::numeric,(_line->>'total_price')::numeric,_line->>'notes',
        CASE WHEN jsonb_typeof(_line->'half_product_ids')='array' THEN ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(_line->'half_product_ids')) ELSE NULL END);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.can_receive_order_payment(_uid uuid,_unit_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=public AS $$
 SELECT _uid IS NOT NULL AND public.has_unit_access(_uid,_unit_id) AND
 (public.has_role(_uid,'admin') OR public.has_role(_uid,'manager') OR public.has_role(_uid,'cashier') OR public.is_developer(_uid)
 OR EXISTS(SELECT 1 FROM public.user_units WHERE user_id=_uid AND unit_id=_unit_id AND role='admin'))
$$;

CREATE OR REPLACE FUNCTION public.confirm_order_receipt(_order_id uuid,_method public.payment_method)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _uid uuid:=auth.uid(); _order public.orders; _paid numeric; _remaining numeric; _register uuid; _payment_id uuid;
BEGIN
  SELECT * INTO _order FROM public.orders WHERE id=_order_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_receive_order_payment(_uid,_order.unit_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _order.status='cancelled' THEN RAISE EXCEPTION 'ORDER_CANCELLED'; END IF;
  IF _order.channel='table' THEN RAISE EXCEPTION 'USE_TABLE_BILL'; END IF;
  IF _method IS NULL OR _order.total_price<=0 THEN RAISE EXCEPTION 'INVALID_PAYMENT'; END IF;
  SELECT coalesce(sum(amount),0) INTO _paid FROM public.order_payments WHERE order_id=_order_id AND confirmed_at IS NOT NULL;
  _remaining:=round(_order.total_price-_paid,2);
  IF _remaining<=0 THEN RETURN jsonb_build_object('ok',true,'already_paid',true); END IF;
  IF _method='cash' THEN
    SELECT id INTO _register FROM public.cash_registers WHERE unit_id=_order.unit_id AND closed_at IS NULL ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;
    IF _register IS NULL THEN RAISE EXCEPTION 'CASH_REGISTER_CLOSED'; END IF;
  END IF;
  SELECT id INTO _payment_id FROM public.order_payments WHERE order_id=_order_id AND confirmed_at IS NULL AND amount=_remaining ORDER BY created_at LIMIT 1 FOR UPDATE;
  IF _payment_id IS NOT NULL THEN
    UPDATE public.order_payments SET confirmed_at=now(),method=_method WHERE id=_payment_id;
  ELSE
    INSERT INTO public.order_payments(order_id,method,amount,confirmed_at) VALUES(_order_id,_method,_remaining,now()) RETURNING id INTO _payment_id;
  END IF;
  IF _register IS NOT NULL THEN
    INSERT INTO public.cash_movements(cash_register_id,type,amount,description,created_by,order_payment_id)
      VALUES(_register,'sale',_remaining,'Recebimento do pedido #'||_order.order_number,_uid,_payment_id);
  END IF;
  UPDATE public.orders SET payment_method=_method::text WHERE id=_order_id;
  IF _method='pix' THEN
    UPDATE public.pix_transactions SET status='confirmed',confirmed_at=now() WHERE order_id=_order_id AND status='pending' AND amount=_remaining;
  END IF;
  INSERT INTO public.admin_logs(action,category,user_id,unit_id,severity,metadata)
    VALUES('Recebimento confirmado','payment',_uid,_order.unit_id,'info',jsonb_build_object('order_id',_order_id,'amount',_remaining,'method',_method));
  RETURN jsonb_build_object('ok',true,'amount',_remaining);
END $$;

CREATE OR REPLACE FUNCTION public.create_whatsapp_order_atomic(_unit_id uuid,_items jsonb,_customer_name text,_customer_phone text,_notes text,_method public.payment_method,_change_for numeric,_delivery_address text DEFAULT NULL,_expected_total numeric DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path=public AS $$
DECLARE _quote jsonb; _order public.orders; _delivery boolean:=nullif(trim(coalesce(_delivery_address,'')),'') IS NOT NULL;
BEGIN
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
END $$;

CREATE OR REPLACE FUNCTION public.create_staff_order_v2(_unit_id uuid,_channel public.order_channel,_items jsonb,_table_id uuid DEFAULT NULL,_customer_name text DEFAULT NULL,_customer_phone text DEFAULT NULL,_notes text DEFAULT NULL,_payments jsonb DEFAULT '[]',_delivery_address text DEFAULT NULL,_payment_method public.payment_method DEFAULT NULL,_change_for numeric DEFAULT NULL,_expected_total numeric DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _uid uuid:=auth.uid(); _quote jsonb; _order public.orders; _session_id uuid; _method public.payment_method; _amount numeric;
BEGIN
  IF _uid IS NULL OR NOT public.has_unit_access(_uid,_unit_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF (_channel='table') <> (_table_id IS NOT NULL) THEN RAISE EXCEPTION 'TABLE_NOT_FOUND'; END IF;
  IF _channel='delivery' AND nullif(trim(coalesce(_delivery_address,'')),'') IS NULL THEN RAISE EXCEPTION 'DELIVERY_ADDRESS_REQUIRED'; END IF;
  _quote:=public.quote_order_items(_unit_id,_items,_channel='delivery',true);
  IF _expected_total IS NOT NULL AND round(_expected_total,2)<>(_quote->>'total')::numeric THEN RAISE EXCEPTION 'PRICE_CHANGED'; END IF;
  IF _table_id IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM public.tables WHERE id=_table_id AND unit_id=_unit_id) THEN RAISE EXCEPTION 'TABLE_NOT_FOUND'; END IF;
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
END $$;

-- Existing callers retain the old signature; no bypass of validation.
CREATE OR REPLACE FUNCTION public.create_staff_order(_unit_id uuid,_channel public.order_channel,_items jsonb,_table_id uuid DEFAULT NULL,_customer_name text DEFAULT NULL,_customer_phone text DEFAULT NULL,_notes text DEFAULT NULL,_payments jsonb DEFAULT '[]')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 RETURN public.create_staff_order_v2(_unit_id,_channel,_items,_table_id,_customer_name,_customer_phone,_notes,_payments);
END $$;

REVOKE ALL ON FUNCTION public.pizza_size_key(text), public.resolve_order_item(uuid,jsonb,boolean,boolean), public.quote_order_items(uuid,jsonb,boolean,boolean), public.insert_quoted_order_items(uuid,jsonb), public.can_receive_order_payment(uuid,uuid), public.create_whatsapp_order_atomic(uuid,jsonb,text,text,text,public.payment_method,numeric,text,numeric), public.confirm_order_receipt(uuid,public.payment_method), public.create_staff_order_v2(uuid,public.order_channel,jsonb,uuid,text,text,text,jsonb,text,public.payment_method,numeric,numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pizza_size_key(text),public.resolve_order_item(uuid,jsonb,boolean,boolean),public.quote_order_items(uuid,jsonb,boolean,boolean),public.insert_quoted_order_items(uuid,jsonb),public.create_whatsapp_order_atomic(uuid,jsonb,text,text,text,public.payment_method,numeric,text,numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.confirm_order_receipt(uuid,public.payment_method),public.create_staff_order_v2(uuid,public.order_channel,jsonb,uuid,text,text,text,jsonb,text,public.payment_method,numeric,numeric) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_public_table_order(_table_token text,_items jsonb,_customer_name text DEFAULT NULL,_customer_phone text DEFAULT NULL,_payment_method text DEFAULT NULL,_change_for numeric DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _table public.tables; _order public.orders; _name text; _phone text; _method text; _session_id uuid; _quote jsonb;
BEGIN
  IF _table_token IS NULL OR length(_table_token)<16 THEN RAISE EXCEPTION 'INVALID_TABLE_TOKEN'; END IF;
  SELECT * INTO _table FROM public.tables WHERE public_token=_table_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_TABLE_TOKEN'; END IF;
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
END $$;

-- Use stored stock movements for reversal, not whatever recipe happens to exist today.
CREATE OR REPLACE FUNCTION public._apply_order_stock(_order_id uuid,_reverse boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _row record; _qty numeric; _prev numeric; _new numeric; _inserted boolean;
BEGIN
  FOR _row IN
    SELECT m.order_item_id,m.inventory_item_id,m.quantity AS qty
      FROM public.order_stock_movements m WHERE _reverse AND m.order_id=_order_id AND m.direction='out'
    UNION ALL
    SELECT oi.id,pi.inventory_item_id,round(sum(oi.quantity*pi.quantity*
        CASE WHEN cardinality(oi.half_product_ids)=2
               AND (SELECT count(DISTINCT pi2.product_id) FROM public.product_ingredients pi2 WHERE pi2.product_id=ANY(oi.half_product_ids))=2
             THEN 0.5 ELSE 1 END),3)
      FROM public.order_items oi JOIN public.orders o ON o.id=oi.order_id
      JOIN public.product_ingredients pi ON
        CASE WHEN cardinality(oi.half_product_ids)=2
             AND (SELECT count(DISTINCT pi2.product_id) FROM public.product_ingredients pi2 WHERE pi2.product_id=ANY(oi.half_product_ids))=2
          THEN pi.product_id=ANY(oi.half_product_ids) ELSE pi.product_id=oi.product_id END
      JOIN public.inventory_items inv ON inv.id=pi.inventory_item_id AND inv.unit_id=o.unit_id
      WHERE NOT _reverse AND oi.order_id=_order_id GROUP BY oi.id,pi.inventory_item_id
      ORDER BY inventory_item_id,order_item_id
  LOOP
    _qty:=_row.qty;
    IF _qty<=0 THEN CONTINUE; END IF;
    _inserted:=false;
    SELECT current_stock INTO _prev FROM public.inventory_items WHERE id=_row.inventory_item_id FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;
    INSERT INTO public.order_stock_movements(order_id,order_item_id,inventory_item_id,quantity,direction)
      VALUES(_order_id,_row.order_item_id,_row.inventory_item_id,_qty,CASE WHEN _reverse THEN 'in' ELSE 'out' END)
      ON CONFLICT(order_item_id,inventory_item_id,direction) DO NOTHING RETURNING true INTO _inserted;
    IF NOT coalesce(_inserted,false) THEN CONTINUE; END IF;
    _new:=CASE WHEN _reverse THEN _prev+_qty ELSE _prev-_qty END;
    INSERT INTO public.inventory_movements(inventory_item_id,type,quantity,previous_stock,new_stock,notes,created_by)
      VALUES(_row.inventory_item_id,CASE WHEN _reverse THEN 'adjustment'::public.inventory_movement_type ELSE 'sale'::public.inventory_movement_type END,
      _qty,_prev,_new,CASE WHEN _reverse THEN 'Estorno automático de pedido' ELSE 'Baixa automática de pedido' END,auth.uid());
    UPDATE public.inventory_items SET current_stock=_new WHERE id=_row.inventory_item_id;
  END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION public._apply_order_stock(uuid,boolean) FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.create_public_table_order(text,jsonb,text,text,text,numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_public_table_order(text,jsonb,text,text,text,numeric) TO service_role;

-- Browser clients must not insert or rewrite financial/order prices directly.
REVOKE INSERT, UPDATE, DELETE ON public.orders, public.order_items, public.order_payments FROM PUBLIC,anon,authenticated;
GRANT UPDATE(status) ON public.orders TO authenticated;
GRANT UPDATE(kitchen_status) ON public.order_items TO authenticated;

-- Book cash at table-payment confirmation, without double recording.
ALTER TABLE public.cash_movements ADD COLUMN IF NOT EXISTS bill_payment_id uuid REFERENCES public.bill_payments(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cash_movement_bill_payment_once ON public.cash_movements(bill_payment_id) WHERE bill_payment_id IS NOT NULL;
CREATE OR REPLACE FUNCTION public._book_table_cash_payment() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _register uuid;
BEGIN
 IF NEW.status='confirmed' AND OLD.status IS DISTINCT FROM 'confirmed' AND NEW.payment_method='cash' THEN
  SELECT id INTO _register FROM public.cash_registers WHERE unit_id=NEW.unit_id AND closed_at IS NULL ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;
  IF _register IS NULL THEN RAISE EXCEPTION 'CASH_REGISTER_CLOSED'; END IF;
  INSERT INTO public.cash_movements(cash_register_id,type,amount,description,created_by,bill_payment_id)
  VALUES(_register,'sale',NEW.amount,'Recebimento de conta de mesa',NEW.confirmed_by,NEW.id)
  ON CONFLICT(bill_payment_id) WHERE bill_payment_id IS NOT NULL DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_book_table_cash_payment ON public.bill_payments;
CREATE TRIGGER trg_book_table_cash_payment AFTER UPDATE OF status ON public.bill_payments FOR EACH ROW EXECUTE FUNCTION public._book_table_cash_payment();
REVOKE EXECUTE ON FUNCTION public._book_table_cash_payment() FROM PUBLIC,anon,authenticated;

-- Keep already-settled transactions in the audit trail. Reopening a cancelled order
-- creates incorrect inventory; cancel a paid order only after actual refund review.
CREATE OR REPLACE FUNCTION public._guard_order_terminal_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF OLD.status='cancelled' AND NEW.status<>'cancelled' THEN RAISE EXCEPTION 'CANCELLED_ORDER_TERMINAL'; END IF;
 IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status='cancelled'
 AND EXISTS(SELECT 1 FROM public.order_payments WHERE order_id=OLD.id AND confirmed_at IS NOT NULL AND refunded_at IS NULL)
 THEN RAISE EXCEPTION 'REFUND_REVIEW_REQUIRED'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_guard_order_terminal_status ON public.orders;
CREATE TRIGGER trg_guard_order_terminal_status BEFORE UPDATE OF status ON public.orders FOR EACH ROW EXECUTE FUNCTION public._guard_order_terminal_status();
REVOKE EXECUTE ON FUNCTION public._guard_order_terminal_status() FROM PUBLIC,anon,authenticated;
-- Register a refund only after the authorized operator has actually returned the money.
CREATE OR REPLACE FUNCTION public.refund_and_cancel_order(_order_id uuid,_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _uid uuid:=auth.uid(); _order public.orders; _p public.order_payments; _register uuid; _total numeric:=0;
BEGIN
 SELECT * INTO _order FROM public.orders WHERE id=_order_id FOR UPDATE;
 IF NOT FOUND OR NOT public.can_receive_order_payment(_uid,_order.unit_id) OR NOT
 (public.has_role(_uid,'admin') OR public.has_role(_uid,'manager') OR public.is_developer(_uid)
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
END $$;
REVOKE ALL ON FUNCTION public.refund_and_cancel_order(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.refund_and_cancel_order(uuid,text) TO authenticated;
COMMIT;
