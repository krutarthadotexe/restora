begin;

-- Required when the earlier customer contacts migration has not been installed.
create table if not exists public.customer_contacts (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  phone text not null check (phone ~ '^[+]?[0-9]{7,15}$'),
  name text not null check (char_length(name) between 1 and 80),
  created_at timestamptz not null default now(),
  primary key (restaurant_id, phone)
);
alter table public.customer_contacts add column if not exists id uuid not null default gen_random_uuid();
create unique index if not exists customer_contacts_id_key on public.customer_contacts(id);
alter table public.customer_contacts enable row level security;
revoke all on public.customer_contacts from anon, authenticated;
grant select on public.customer_contacts to authenticated;
drop policy if exists customer_contacts_read_members on public.customer_contacts;
create policy customer_contacts_read_members on public.customer_contacts
  for select to authenticated
  using (exists (
    select 1 from public.restaurant_memberships m
    where m.restaurant_id = customer_contacts.restaurant_id and m.user_id = (select auth.uid())
  ));

create table if not exists public.customer_table_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  customer_id uuid not null references public.customer_contacts(id),
  customer_name text not null,
  customer_phone text not null,
  restaurant_id uuid not null references public.restaurants(id),
  table_id uuid not null,
  expires_at timestamptz not null default now() + interval '365 days',
  paid_at timestamptz,
  paid_paise bigint,
  paid_by uuid,
  revoked_at timestamptz
);
alter table public.customer_table_sessions enable row level security;
revoke all on public.customer_table_sessions from public, anon, authenticated;

alter table public.orders add column if not exists customer_session_id uuid
  references public.customer_table_sessions(id) on delete set null;
alter table public.orders add column if not exists customer_request_id uuid;
create index if not exists orders_customer_session_idx on public.orders(customer_session_id);
create unique index if not exists orders_customer_request_idx
  on public.orders(customer_session_id, customer_request_id);

create or replace function public.customer_session_snapshot(p_hash text, p_slug text, p_qr text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  session_row public.customer_table_sessions;
begin
  select s.* into session_row
  from public.customer_table_sessions s
  join public.restaurants r on r.id = s.restaurant_id
  join public.restaurant_tables t on t.id = s.table_id and t.restaurant_id = r.id
  where s.token_hash = p_hash and s.revoked_at is null and s.expires_at > now()
    and r.slug = p_slug and t.qr_token::text = p_qr;
  if not found then return null; end if;
  if session_row.expires_at < now() + interval '364 days' then
    update public.customer_table_sessions set expires_at = now() + interval '365 days'
    where id = session_row.id and revoked_at is null and expires_at > now();
    if not found then return null; end if;
  end if;

  return jsonb_build_object(
    'name', session_row.customer_name,
    'paid_at', session_row.paid_at,
    'paid_paise', session_row.paid_paise,
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'order_number', o.order_number, 'status', o.status, 'total_paise', o.total_paise,
        'placed_at', o.placed_at
      ) order by o.placed_at desc, o.id desc)
      from public.orders o where o.customer_session_id = session_row.id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.customer_session_login(
  p_hash text, p_slug text, p_qr text, p_name text, p_phone text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target_restaurant uuid;
  target_table uuid;
  contact_id uuid;
  existing jsonb;
  clean_name text := btrim(p_name);
  clean_phone text := regexp_replace(p_phone, '[[:space:]().-]', '', 'g');
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or clean_name is null
     or char_length(clean_name) not between 1 and 80
     or clean_phone is null or clean_phone !~ '^[+]?[0-9]{7,15}$' then return null; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_hash, 0));
  existing := public.customer_session_snapshot(p_hash, p_slug, p_qr);
  if existing is not null then return existing; end if;
  if exists (select 1 from public.customer_table_sessions where token_hash = p_hash) then
    raise sqlstate 'PT410' using message = 'This credential has expired.';
  end if;

  if clean_phone ~ '^[6-9][0-9]{9}$' then clean_phone := '+91' || clean_phone; end if;

  select r.id, t.id into target_restaurant, target_table
  from public.restaurants r
  join public.restaurant_tables t on t.restaurant_id = r.id
  where r.slug = p_slug and t.qr_token::text = p_qr and t.is_active
  limit 1;
  if not found then return null; end if;

  insert into public.customer_contacts(restaurant_id, phone, name)
  values (target_restaurant, clean_phone, clean_name)
  on conflict (restaurant_id, phone) do nothing;

  select c.id into strict contact_id from public.customer_contacts c
  where c.restaurant_id = target_restaurant and c.phone = clean_phone;

  insert into public.customer_table_sessions(
    token_hash, customer_id, customer_name, customer_phone, restaurant_id, table_id
  ) values (p_hash, contact_id, clean_name, clean_phone, target_restaurant, target_table);

  return public.customer_session_snapshot(p_hash, p_slug, p_qr);
end;
$$;

-- The existing ordering RPC still calculates prices and writes orders and line items.
-- This trigger links its insert only while called inside the authenticated session RPC.
create or replace function public.link_customer_session_order()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  session_id uuid := nullif(current_setting('restora.customer_session', true), '')::uuid;
begin
  if session_id is not null then
    if not exists (
      select 1 from public.customer_table_sessions s
      where s.id = session_id and s.restaurant_id = new.restaurant_id and s.table_id = new.table_id
        and s.paid_at is null and s.revoked_at is null and s.expires_at > now()
    ) then raise exception 'Order does not match the customer session'; end if;
    new.customer_session_id := session_id;
    new.customer_request_id := nullif(current_setting('restora.customer_request', true), '')::uuid;
  elsif new.customer_session_id is not null or new.customer_request_id is not null then
    raise exception 'Customer session must be assigned by checkout';
  end if;
  return new;
end;
$$;
drop trigger if exists orders_link_customer_session on public.orders;
create trigger orders_link_customer_session before insert on public.orders
for each row execute function public.link_customer_session_order();

create or replace function public.customer_session_checkout(
  p_hash text, p_slug text, p_qr text, p_items jsonb, p_note text, p_request uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  session_row public.customer_table_sessions;
  previous_order public.orders;
  result jsonb;
  rpc_signature text;
begin
  select s.* into session_row
  from public.customer_table_sessions s
  join public.restaurants r on r.id = s.restaurant_id
  join public.restaurant_tables t on t.id = s.table_id and t.restaurant_id = r.id
  where s.token_hash = p_hash and s.revoked_at is null and s.expires_at > now()
    and r.slug = p_slug and t.qr_token::text = p_qr and t.is_active
  for update of s;
  if not found then raise sqlstate 'PT401' using message = 'Your session expired. Check in again.'; end if;

  select * into previous_order from public.orders
  where customer_session_id = session_row.id and customer_request_id = p_request;
  if found then
    return jsonb_build_object('success', true, 'order_number', previous_order.order_number,
      'total_paise', previous_order.total_paise);
  end if;
  if session_row.paid_at is not null then raise sqlstate 'PT409' using message = 'This table bill has been paid.'; end if;
  if p_request is null or jsonb_typeof(p_items) is distinct from 'array' then
    raise sqlstate 'PT400' using message = 'Invalid order.';
  end if;

  -- Match the deployed RPC's argument types, including deployments using UUID QR tokens.
  select format('select to_jsonb(public.place_customer_order(
      p_restaurant_slug => $1::%s, p_table_token => $2::%s,
      p_items => $3::%s, p_customer_note => $4::%s))',
      (p.proargtypes[array_position(p.proargnames, 'p_restaurant_slug') - 1])::regtype,
      (p.proargtypes[array_position(p.proargnames, 'p_table_token') - 1])::regtype,
      (p.proargtypes[array_position(p.proargnames, 'p_items') - 1])::regtype,
      (p.proargtypes[array_position(p.proargnames, 'p_customer_note') - 1])::regtype)
    into strict rpc_signature
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'place_customer_order' and p.pronargs = 4
    and p.proargnames @> array['p_restaurant_slug', 'p_table_token', 'p_items', 'p_customer_note'];

  perform set_config('restora.customer_session', session_row.id::text, true);
  perform set_config('restora.customer_request', p_request::text, true);
  execute rpc_signature into result using p_slug, p_qr, p_items, p_note;
  if result->>'success' = 'true' and not exists (
    select 1 from public.orders where customer_session_id = session_row.id and customer_request_id = p_request
  ) then raise exception 'Checkout failed to associate the order'; end if;
  return result;
end;
$$;

create or replace function public.customer_session_logout(p_hash text, p_slug text, p_qr text)
returns boolean language sql security definer set search_path = '' as $$
  with ended as (
    update public.customer_table_sessions s set revoked_at = now()
    from public.restaurants r, public.restaurant_tables t
    where s.token_hash = p_hash and s.paid_at is not null and s.revoked_at is null and s.expires_at > now()
      and r.id = s.restaurant_id and r.slug = p_slug
      and t.id = s.table_id and t.restaurant_id = r.id and t.qr_token::text = p_qr
    returning s.id
  ) select exists(select 1 from ended);
$$;

create or replace function public.customer_session_bill(p_session_id uuid, p_confirm_paise bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  session_row public.customer_table_sessions;
  amount bigint;
begin
  select s.* into session_row from public.customer_table_sessions s
  where s.id = p_session_id and exists (
    select 1 from public.restaurant_memberships m
    where m.restaurant_id = s.restaurant_id and m.user_id = (select auth.uid())
  )
  for update of s;
  if not found then raise sqlstate 'PT404' using message = 'This table bill was not found.'; end if;
  if session_row.paid_at is not null then
    return jsonb_build_object('paid', true, 'total_paise', session_row.paid_paise);
  end if;

  select coalesce(sum(o.total_paise), 0) into amount from public.orders o
  where o.customer_session_id = session_row.id and o.status <> 'cancelled';
  if p_confirm_paise is not null then
    if amount <> p_confirm_paise then
      raise sqlstate 'PT409' using message = 'The bill changed. Review the new total and try again.';
    end if;
    update public.customer_table_sessions set paid_at = now(), paid_paise = amount, paid_by = (select auth.uid())
    where id = session_row.id;
  end if;
  return jsonb_build_object('paid', p_confirm_paise is not null, 'total_paise', amount);
end;
$$;

create or replace function public.protect_customer_bill_order()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  settled_at timestamptz;
begin
  if tg_op = 'UPDATE' and (
    old.customer_session_id is distinct from new.customer_session_id
    or old.customer_request_id is distinct from new.customer_request_id
    or (old.customer_session_id is not null and (
      old.restaurant_id is distinct from new.restaurant_id or old.table_id is distinct from new.table_id
    ))
  ) then
    -- Preserve the session snapshot if an existing table FK clears an order's table.
    if not (pg_trigger_depth() > 1 and new.table_id is null
      and new.customer_session_id is not distinct from old.customer_session_id
      and new.customer_request_id is not distinct from old.customer_request_id
      and new.restaurant_id is not distinct from old.restaurant_id) then
      raise exception 'Order session details cannot be changed';
    end if;
  end if;
  if old.customer_session_id is not null then
    if tg_op = 'DELETE' or (old.status = 'cancelled') is distinct from (new.status = 'cancelled')
      or old.total_paise is distinct from new.total_paise then
      select paid_at into settled_at from public.customer_table_sessions
      where id = old.customer_session_id for update;
      if settled_at is not null then raise exception 'This order belongs to a settled bill'; end if;
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
drop trigger if exists orders_protect_customer_bill on public.orders;
create trigger orders_protect_customer_bill before update or delete on public.orders
for each row execute function public.protect_customer_bill_order();

revoke all on function public.customer_session_snapshot(text, text, text),
  public.customer_session_login(text, text, text, text, text),
  public.customer_session_checkout(text, text, text, jsonb, text, uuid),
  public.customer_session_logout(text, text, text),
  public.link_customer_session_order(), public.protect_customer_bill_order()
  from public, anon, authenticated;
grant execute on function public.customer_session_snapshot(text, text, text),
  public.customer_session_login(text, text, text, text, text),
  public.customer_session_checkout(text, text, text, jsonb, text, uuid),
  public.customer_session_logout(text, text, text) to service_role;
revoke all on function public.customer_session_bill(uuid, bigint) from public, anon, authenticated;
grant execute on function public.customer_session_bill(uuid, bigint) to authenticated;

-- Check deployment compatibility before changing access to the legacy checkout RPC.
do $$
declare
  checkout_proc regprocedure;
begin
  select p.oid::regprocedure into strict checkout_proc
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'place_customer_order' and p.pronargs = 4
    and p.proargnames @> array['p_restaurant_slug', 'p_table_token', 'p_items', 'p_customer_note'];
  execute format('revoke execute on function %s from public, anon, authenticated', checkout_proc);
end;
$$;

notify pgrst, 'reload schema';
commit;
