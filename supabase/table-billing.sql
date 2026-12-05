begin;

alter table public.orders add column if not exists customer_name text;
update public.orders o set customer_name = s.customer_name
from public.customer_table_sessions s
where o.customer_session_id = s.id and o.customer_name is null;

create or replace function public.capture_order_customer_name()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.customer_session_id is not null then
    select s.customer_name into new.customer_name from public.customer_table_sessions s
    where s.id = new.customer_session_id;
  end if;
  return new;
end;
$$;
drop trigger if exists orders_set_customer_name on public.orders;
create trigger orders_set_customer_name before insert on public.orders
for each row execute function public.capture_order_customer_name();

-- Older deployments can inherit the caller's search path. Give those versions
-- the trusted schemas used by checkout so wrappers can keep an empty search path.
do $$
declare checkout_signature text;
begin
  select pg_catalog.oidvectortypes(p.proargtypes) into checkout_signature
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='place_customer_order' and p.pronargs=4
    and p.proargnames @> array['p_restaurant_slug','p_table_token','p_items','p_customer_note']
    and not exists (select 1 from unnest(p.proconfig) setting where setting like 'search_path=%');
  if checkout_signature is not null then
    execute format('alter function public.place_customer_order(%s) set search_path = pg_catalog, public, pg_temp',
      checkout_signature);
  end if;
end;
$$;

-- Revoke guest checkout if an earlier version of this migration was applied.
do $$
declare
  signature text;
begin
  foreach signature in array array[
    'public.place_named_guest_order(text,text,jsonb,text,text,uuid)',
    'public.named_guest_order_status(text,text,uuid)'
  ] loop
    if to_regprocedure(signature) is not null then
      execute format('revoke all on function %s from public,anon,authenticated', signature);
    end if;
  end loop;
end;
$$;

create table if not exists public.restaurant_bills (
  id uuid primary key default gen_random_uuid(),
  bill_number bigint generated always as identity unique,
  restaurant_id uuid not null references public.restaurants(id),
  table_id uuid,
  request_id uuid not null,
  restaurant_name text not null,
  table_number text not null,
  customers text[] not null,
  orders jsonb not null,
  items jsonb not null,
  subtotal_paise bigint not null check (subtotal_paise >= 0),
  total_paise bigint not null check (total_paise >= 0),
  created_at timestamptz not null default now(),
  created_by uuid not null,
  paid_at timestamptz,
  paid_by uuid,
  payment_method text check (payment_method in ('cash','upi','card')),
  unique (restaurant_id, request_id),
  check ((paid_at is null and paid_by is null and payment_method is null)
      or (paid_at is not null and paid_by is not null and payment_method is not null))
);
create index if not exists restaurant_bills_recent_idx on public.restaurant_bills(restaurant_id, created_at desc, id);
create index if not exists restaurant_bills_paid_idx on public.restaurant_bills(restaurant_id, paid_at);
create table if not exists public.restaurant_bill_orders (
  order_id uuid primary key references public.orders(id),
  bill_id uuid not null references public.restaurant_bills(id)
);
create index if not exists restaurant_bill_orders_bill_idx on public.restaurant_bill_orders(bill_id);

alter table public.restaurant_bills enable row level security;
alter table public.restaurant_bill_orders enable row level security;
revoke all on public.restaurant_bills, public.restaurant_bill_orders from public, anon, authenticated;
grant select on public.restaurant_bills to authenticated;
drop policy if exists restaurant_bill_members_read on public.restaurant_bills;
create policy restaurant_bill_members_read on public.restaurant_bills for select to authenticated
using (exists (select 1 from public.restaurant_memberships m
  where m.restaurant_id=restaurant_bills.restaurant_id and m.user_id=(select auth.uid())));

create or replace function public.restora_require_member(p_restaurant uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.restaurant_memberships m
    where m.restaurant_id=p_restaurant and m.user_id=(select auth.uid()))
  then raise sqlstate 'PT403' using message='Restaurant access denied.'; end if;
end;
$$;

create or replace function public.restora_bill_eligible(p_status text, p_paid_at timestamptz)
returns boolean language sql immutable set search_path = '' as $$
  select p_status in ('ready','served') and p_paid_at is null;
$$;

create or replace function public.restora_order_table_stats(p_restaurant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.restora_require_member(p_restaurant);
  return jsonb_build_object(
    'tables', coalesce((select jsonb_agg(to_jsonb(t) order by t.table_number) from (
      select id, table_number, is_active from public.restaurant_tables where restaurant_id=p_restaurant
    ) t),'[]'::jsonb),
    'active',coalesce((select jsonb_agg(to_jsonb(a)) from (
      select table_id, count(*) as count, coalesce(sum(total_paise),0) as total
      from public.orders where restaurant_id=p_restaurant and status in ('placed','accepted','preparing','ready')
      group by table_id
    ) a),'[]'::jsonb)
  );
end;
$$;

create or replace function public.restora_billing_workspace(p_restaurant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.restora_require_member(p_restaurant);
  return (
    with eligible as materialized (
      select o.id, o.table_id, o.order_number, coalesce(o.customer_name,s.customer_name,'Guest') as customer_name,
        o.status,o.placed_at,o.subtotal_paise,o.total_paise,
        coalesce((select jsonb_agg(jsonb_build_object(
          'id', i.id, 'item_name',i.item_name,'portion',i.portion,'quantity',i.quantity,
          'unit_price_paise',i.unit_price_paise,'line_total_paise',i.line_total_paise
        ) order by i.id) from public.order_items i where i.order_id=o.id and i.restaurant_id=p_restaurant),'[]'::jsonb) items
      from public.orders o left join public.customer_table_sessions s on s.id=o.customer_session_id
      where o.restaurant_id=p_restaurant and public.restora_bill_eligible(o.status::text,s.paid_at)
        and not exists(select 1 from public.restaurant_bill_orders x where x.order_id=o.id)
    ), unpaid as materialized (
      select id, table_id,table_number,bill_number,customers,total_paise,created_at
      from public.restaurant_bills where restaurant_id=p_restaurant and paid_at is null
    ), today as (
      select (date_trunc('day',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata') start_at
    )
    select jsonb_build_object(
      'tables',coalesce((select jsonb_agg(to_jsonb(t) order by t.table_number) from (
        select id,table_number from public.restaurant_tables where restaurant_id=p_restaurant
      ) t),'[]'::jsonb),
      'eligible',coalesce((select jsonb_agg(to_jsonb(e) order by e.placed_at,e.id) from eligible e),'[]'::jsonb),
      'unpaid',coalesce((select jsonb_agg(to_jsonb(u) order by u.created_at,u.id) from unpaid u),'[]'::jsonb),
      'pending_tables',(select count(*) from (
        select table_id from eligible where table_id is not null
        union select table_id from unpaid where table_id is not null
      ) p),
      'outstanding',coalesce((select sum(total_paise) from eligible),0)+coalesce((select sum(total_paise) from unpaid),0),
      'paid_today',(select count(*) from public.restaurant_bills b,today d
        where b.restaurant_id=p_restaurant and b.paid_at>=d.start_at),
      'collected_today',coalesce((select sum(total_paise) from public.restaurant_bills b,today d
        where b.restaurant_id=p_restaurant and b.paid_at>=d.start_at),0)
    )
  );
end;
$$;

create or replace function public.restora_generate_bill(p_restaurant uuid, p_order_ids uuid[], p_request uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  bill public.restaurant_bills;
  n integer;
  target_table uuid;
  table_label text;
  restaurant_label text;
  names text[];
  orders_snapshot jsonb;
  item_snapshot jsonb;
  subtotal bigint;
  total bigint;
begin
  perform public.restora_require_member(p_restaurant);
  if p_request is null or coalesce(cardinality(p_order_ids),0) not between 1 and 100 then
    raise sqlstate 'PT400' using message='Select between 1 and 100 orders.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_restaurant::text||p_request::text,0));
  select * into bill from public.restaurant_bills where restaurant_id=p_restaurant and request_id=p_request;
  if found then return to_jsonb(bill); end if;

  -- Lock in a consistent order before taking the snapshot or reserving orders.
  perform o.id from public.orders o
    where o.restaurant_id=p_restaurant and o.id=any(p_order_ids) order by o.id for update;
  select count(*) into n from public.orders o
    left join public.customer_table_sessions s on s.id=o.customer_session_id
    where o.restaurant_id=p_restaurant and o.id=any(p_order_ids)
      and public.restora_bill_eligible(o.status::text,s.paid_at)
      and not exists(select 1 from public.restaurant_bill_orders x where x.order_id=o.id);
  if n<>cardinality(p_order_ids) then raise sqlstate 'PT409' using message='One or more orders are no longer eligible for billing.'; end if;

  select o.table_id into target_table from public.orders o where o.id=p_order_ids[1];
  if exists(select 1 from public.orders o where o.id=any(p_order_ids)
      and o.table_id is distinct from target_table) then
    raise sqlstate 'PT400' using message='Select orders from the same table.';
  end if;
  if target_table is null and n>1 then
    raise sqlstate 'PT400' using message='Orders with no table must be billed separately.';
  end if;
  select r.name into restaurant_label from public.restaurants r where r.id=p_restaurant;
  select t.table_number::text into table_label from public.restaurant_tables t
    where t.id=target_table and t.restaurant_id=p_restaurant;

  select array_agg(distinct coalesce(o.customer_name,s.customer_name,'Guest')),
    jsonb_agg(jsonb_build_object('order_number',o.order_number,'customer_name',
      coalesce(o.customer_name,s.customer_name,'Guest'),'placed_at',o.placed_at) order by o.placed_at,o.id),
    sum(o.subtotal_paise),sum(o.total_paise)
    into names,orders_snapshot,subtotal,total
  from public.orders o left join public.customer_table_sessions s on s.id=o.customer_session_id
  where o.restaurant_id=p_restaurant and o.id=any(p_order_ids);
  select coalesce(jsonb_agg(jsonb_build_object(
    'order_number',o.order_number,'item_name',i.item_name,'portion',i.portion,'quantity',i.quantity,
    'unit_price_paise',i.unit_price_paise,'line_total_paise',i.line_total_paise)
    order by o.placed_at,o.id,i.id),'[]'::jsonb)
  into item_snapshot
  from public.order_items i join public.orders o on o.id=i.order_id
  where i.restaurant_id=p_restaurant and o.id=any(p_order_ids);

  insert into public.restaurant_bills(restaurant_id,table_id,request_id,restaurant_name,table_number,
    customers,orders,items,subtotal_paise,total_paise,created_by)
  values(p_restaurant,target_table,p_request,restaurant_label,coalesce(table_label,'Unassigned'),
    names,orders_snapshot,item_snapshot,subtotal,total,auth.uid()) returning * into bill;
  insert into public.restaurant_bill_orders(order_id,bill_id)
  select o.id,bill.id from public.orders o where o.restaurant_id=p_restaurant and o.id=any(p_order_ids);
  return to_jsonb(bill);
end;
$$;

create or replace function public.restora_record_bill_payment(p_restaurant uuid,p_bill uuid,p_method text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  bill public.restaurant_bills;
begin
  perform public.restora_require_member(p_restaurant);
  if p_method is null or p_method not in ('cash','upi','card') then
    raise sqlstate 'PT400' using message='Choose Cash, UPI, or Card.';
  end if;
  select * into bill from public.restaurant_bills where id=p_bill and restaurant_id=p_restaurant for update;
  if not found then raise sqlstate 'PT404' using message='Bill not found.'; end if;
  if bill.paid_at is not null then return to_jsonb(bill); end if;

  -- Serialize payments against new orders and other payments for the same customer sessions.
  perform s.id from public.customer_table_sessions s where s.id in (
    select o.customer_session_id from public.orders o
    join public.restaurant_bill_orders x on x.order_id=o.id where x.bill_id=bill.id
  ) order by s.id for update;
  update public.restaurant_bills set paid_at=now(),paid_by=auth.uid(),payment_method=p_method
    where id=bill.id returning * into bill;

  update public.customer_table_sessions s set paid_at=bill.paid_at,paid_by=bill.paid_by,
    paid_paise=(select coalesce(sum(o.total_paise),0) from public.orders o
      where o.customer_session_id=s.id and o.status<>'cancelled')
  where s.paid_at is null and s.restaurant_id=p_restaurant and s.id in (
    select o.customer_session_id from public.orders o
    join public.restaurant_bill_orders x on x.order_id=o.id where x.bill_id=bill.id
  ) and not exists (
    select 1 from public.orders o where o.customer_session_id=s.id and o.status<>'cancelled'
      and not exists(select 1 from public.restaurant_bill_orders x join public.restaurant_bills b on b.id=x.bill_id
        where x.order_id=o.id and b.paid_at is not null)
  );
  return to_jsonb(bill);
end;
$$;

create or replace function public.restora_guard_billed_order()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.restaurant_bill_orders x where x.order_id=old.id) and (
    new.status='cancelled' or new.total_paise is distinct from old.total_paise
    or new.subtotal_paise is distinct from old.subtotal_paise
    or new.restaurant_id is distinct from old.restaurant_id
    or (new.table_id is distinct from old.table_id and not (new.table_id is null and pg_trigger_depth()>1))
  ) then raise exception 'This order is on a saved bill.'; end if;
  return new;
end;
$$;
drop trigger if exists orders_guard_billed_update on public.orders;
create trigger orders_guard_billed_update before update on public.orders
for each row execute function public.restora_guard_billed_order();

revoke all on function public.capture_order_customer_name(),public.restora_require_member(uuid),
  public.restora_bill_eligible(text,timestamptz),public.restora_guard_billed_order()
  from public,anon,authenticated;
revoke all on function public.restora_order_table_stats(uuid),public.restora_billing_workspace(uuid),
  public.restora_generate_bill(uuid,uuid[],uuid),public.restora_record_bill_payment(uuid,uuid,text)
  from public,anon,authenticated;
grant execute on function public.restora_order_table_stats(uuid),public.restora_billing_workspace(uuid),
  public.restora_generate_bill(uuid,uuid[],uuid),public.restora_record_bill_payment(uuid,uuid,text) to authenticated;
revoke execute on function public.customer_session_bill(uuid,bigint) from public,anon,authenticated;

do $$
declare table_name text;
begin
  if exists(select 1 from pg_catalog.pg_publication where pubname='supabase_realtime') then
    foreach table_name in array array['orders','order_items','restaurant_tables','restaurant_bills'] loop
      if not exists(select 1 from pg_catalog.pg_publication_tables p
        where p.pubname='supabase_realtime' and p.schemaname='public' and p.tablename=table_name)
      then execute format('alter publication supabase_realtime add table public.%I',table_name); end if;
    end loop;
  end if;
end;
$$;
notify pgrst,'reload schema';
commit;
