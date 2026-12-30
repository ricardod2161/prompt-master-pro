\set QUIET 1
-- Cada bloco falha (ON_ERROR_STOP) se a proteção não funcionar.
create or replace function public.t_denied(_sql text) returns void language plpgsql as $$
declare n bigint;
begin
  begin execute _sql; get diagnostics n = row_count;
  exception when others then return; end;
  if n > 0 then raise exception 'PERMITIDO INDEVIDAMENTE: %', _sql; end if;
end $$;
create or replace function public.t_ok(_c boolean, _m text) returns void language plpgsql as $$
begin if _c is not true then raise exception 'FALHOU: %', _m; end if; end $$;

insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-00000000000a','dono-a@x'),('00000000-0000-0000-0000-00000000000b','dono-b@x'),('00000000-0000-0000-0000-00000000000c','garcom@x');
insert into units(id,name) values ('11111111-1111-1111-1111-111111111111','A'),('22222222-2222-2222-2222-222222222222','B');
insert into user_units(user_id,unit_id,role,is_owner) values
 ('00000000-0000-0000-0000-00000000000a','11111111-1111-1111-1111-111111111111','admin',true),
 ('00000000-0000-0000-0000-00000000000b','22222222-2222-2222-2222-222222222222','admin',true),
 ('00000000-0000-0000-0000-00000000000b','11111111-1111-1111-1111-111111111111','waiter',false),
 ('00000000-0000-0000-0000-00000000000c','11111111-1111-1111-1111-111111111111',null,false);
insert into user_roles(user_id,role) values
 ('00000000-0000-0000-0000-00000000000a','admin'),('00000000-0000-0000-0000-00000000000b','admin'),('00000000-0000-0000-0000-00000000000c','waiter');
insert into marketing_credits(unit_id) values ('11111111-1111-1111-1111-111111111111');
insert into tables(id,unit_id,number) values ('33333333-3333-3333-3333-333333333333','11111111-1111-1111-1111-111111111111',1),('44444444-4444-4444-4444-444444444444','11111111-1111-1111-1111-111111111111',2);
insert into table_sessions(id,unit_id,table_id,status) values ('55555555-5555-5555-5555-555555555555','11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333','open');
insert into orders(unit_id,table_id,session_id,channel,status,total_price)
 select '11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333','55555555-5555-5555-5555-555555555555','table',s::order_status,50 from unnest(array['pending','preparing','ready']) s;

-- Garçom
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select t_denied('update marketing_credits set bonus_credits = 999999');
select t_denied('update orders set total_price = 0.01');
select t_denied('update orders set status = ''delivered'' where status = ''pending''');
select t_denied('update tables set archived_at = now()');
select t_denied('delete from tables where number = 2');
select t_denied('select ai_credit_adjust(''marketing'', 100000)');
select t_ok((deliver_ready_table_orders('33333333-3333-3333-3333-333333333333','55555555-5555-5555-5555-555555555555')->>'delivered_count')::int = 1, 'garçom entrega só o pronto');
update orders set status = 'preparing' where status = 'pending';
update tables set qr_code = 'x' where number = 2;

-- Dono de restaurante não mexe na carteira da plataforma
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t_denied('select ai_credit_adjust(''marketing'', 100000)');
select t_denied('select ai_system_set_status(''whatsapp'', ''blocked'')');
reset role;
select t_ok(can_receive_order_payment('00000000-0000-0000-0000-00000000000a','11111111-1111-1111-1111-111111111111'), 'dono recebe pagamento');
set role authenticated;

-- Admin da unidade B é só garçom na A
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select t_denied('select reset_unit_data(''11111111-1111-1111-1111-111111111111'')');
select t_denied('select remove_or_archive_table(''44444444-4444-4444-4444-444444444444'')');

reset role;
select t_ok((select count(*) from orders) = 3, 'pedidos preservados');
insert into owner_plans(user_id,tier,status,asaas_customer_id,asaas_subscription_id,current_period_end)
 values ('00000000-0000-0000-0000-00000000000a','pro','past_due','c1','s1', now() + interval '20 days');
select asaas_apply_webhook_event('e1','SUBSCRIPTION_DELETED',null,'s1','c1','00000000-0000-0000-0000-00000000000a','pro',0,'canceled',null,now());
select t_ok((select current_period_end <= now() from owner_plans where asaas_subscription_id='s1'), 'inadimplente não recupera acesso');

-- Sprint Final: order_payments, decide_bill_payment, pix_transactions, cash_registers, estoque e máquina de estados
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t_denied('insert into order_payments(order_id,method,amount,confirmed_at) select id,''cash'',50,now() from orders limit 1');
select t_denied('insert into cash_registers(unit_id,initial_amount,opened_by) values (''11111111-1111-1111-1111-111111111111'',100,''00000000-0000-0000-0000-00000000000a'')');
select t_denied('insert into pix_transactions(unit_id,transaction_id,pix_code,amount,status,expires_at) values (''11111111-1111-1111-1111-111111111111'',''tx1'',''code'',10,''pending'',now()+interval ''1 hour'')');

-- Garçom não aprova bill_payment nem altera estoque
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select t_denied('select decide_bill_payment(gen_random_uuid(), true)');
select t_denied('insert into inventory_items(unit_id,name,unit_measure,current_stock,min_stock) values (''11111111-1111-1111-1111-111111111111'',''Farinha'',''kg'',10,2)');

-- Pedido concluído não pode ser reaberto
reset role;
update orders set status = 'completed' where id = (select id from orders where status = 'ready' limit 1);
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select t_denied('update orders set status = ''pending'' where status = ''completed''');
reset role;
