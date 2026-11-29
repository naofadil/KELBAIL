-- KELBAIL / socle de billetterie transactionnelle (Supabase PostgreSQL).
-- À appliquer sur un projet KELBAIL DÉDIÉ, pas sur une base d'un autre produit.
-- Aucun billet d'admission ne peut être émis via une simple requête navigateur.
-- Les RPC privileged ont un search_path fermé et des grants explicites.
-- Dépendance : auth.users géré par Supabase Auth.

create table if not exists public.kb_events (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null references auth.users(id),
  title text not null check (length(btrim(title)) between 3 and 200),
  starts_at timestamptz not null,
  price_xof bigint not null check (price_xof >= 0),
  capacity integer not null check (capacity > 0),
  status text not null default 'draft' check (status in ('draft', 'published', 'cancelled')),
  created_at timestamptz not null default now()
);

create table if not exists public.kb_orders (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.kb_events(id),
  buyer_id uuid not null references auth.users(id),
  quantity integer not null check (quantity between 1 and 10),
  unit_price_xof bigint not null check (unit_price_xof >= 0),
  amount_xof bigint not null check (amount_xof >= 0),
  request_key uuid not null,
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'cancelled', 'expired', 'refund_required')),
  expires_at timestamptz not null,
  provider_name text,
  provider_transaction_id text unique,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  unique (buyer_id, request_key)
);

create index if not exists kb_orders_event_status_idx
  on public.kb_orders(event_id, status, expires_at);
create index if not exists kb_orders_buyer_event_idx
  on public.kb_orders(buyer_id, event_id);

create table if not exists public.kb_tickets (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.kb_orders(id),
  event_id uuid not null references public.kb_events(id),
  buyer_id uuid not null references auth.users(id),
  code uuid not null unique default gen_random_uuid(),
  status text not null default 'active' check (status in ('active', 'used', 'void')),
  scanned_at timestamptz,
  scanned_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create index if not exists kb_tickets_buyer_idx on public.kb_tickets(buyer_id, event_id);
create table if not exists public.kb_staff (
  event_id uuid not null references public.kb_events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  is_active boolean not null default true,
  primary key (event_id, user_id)
);

create table if not exists public.kb_payment_receipts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.kb_orders(id),
  provider_name text not null,
  provider_transaction_id text not null unique,
  amount_xof bigint not null,
  verified_at timestamptz not null default now()
);

create table if not exists public.kb_scan_attempts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.kb_events(id),
  ticket_id uuid references public.kb_tickets(id),
  scanned_by uuid not null references auth.users(id),
  result text not null check (result in ('valid','used','void','not_found')),
  created_at timestamptz not null default now()
);

-- Accès direct : lecture minimale ; les écritures sont réservées aux RPC.
alter table public.kb_events enable row level security;
alter table public.kb_orders enable row level security;
alter table public.kb_tickets enable row level security;
alter table public.kb_staff enable row level security;
alter table public.kb_payment_receipts enable row level security;
alter table public.kb_scan_attempts enable row level security;

revoke all on public.kb_events, public.kb_orders, public.kb_tickets,
  public.kb_staff, public.kb_payment_receipts, public.kb_scan_attempts from anon, authenticated;
grant select on public.kb_events to anon, authenticated;
grant select on public.kb_orders, public.kb_tickets, public.kb_staff to authenticated;

create policy kb_events_read on public.kb_events for select to anon, authenticated
  using (status = 'published' or organizer_id = (select auth.uid()));
create policy kb_orders_read on public.kb_orders for select to authenticated
  using (buyer_id = (select auth.uid()));
create policy kb_tickets_read on public.kb_tickets for select to authenticated
  using (buyer_id = (select auth.uid()));
create policy kb_staff_read on public.kb_staff for select to authenticated
  using (user_id = (select auth.uid()));

-- 1) Réservation sous verrou de l'événement (évite les oversells simultanés).
-- 15 minutes pour payer ; les réservations expirées ne retiennent plus les places.
create or replace function public.kb_reserve(
  p_event_id uuid, p_quantity integer, p_request_key uuid
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_event public.kb_events%rowtype;
  v_existing public.kb_orders%rowtype;
  v_taken bigint;
  v_own bigint;
  v_new public.kb_orders%rowtype;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if p_quantity not between 1 and 10 or p_request_key is null then
    raise exception 'INVALID_QUANTITY_OR_KEY';
  end if;
  select * into v_event from public.kb_events where id = p_event_id for update;
  if not found or v_event.status <> 'published' or v_event.starts_at <= now() then
    raise exception 'EVENT_NOT_AVAILABLE';
  end if;
  select * into v_existing from public.kb_orders
    where buyer_id = v_user and request_key = p_request_key;
  if found then
    if v_existing.event_id <> p_event_id or v_existing.quantity <> p_quantity then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return jsonb_build_object('id', v_existing.id, 'status', v_existing.status,
      'amount_xof', v_existing.amount_xof, 'expires_at', v_existing.expires_at);
  end if;
  select coalesce(sum(quantity), 0) into v_taken from public.kb_orders
   where event_id = p_event_id and
     (status = 'paid' or (status = 'pending' and expires_at > now()));
  if v_taken + p_quantity > v_event.capacity then raise exception 'SOLD_OUT'; end if;
  select coalesce(sum(quantity), 0) into v_own from public.kb_orders
   where event_id = p_event_id and buyer_id = v_user
     and (status = 'paid' or (status = 'pending' and expires_at > now()));
  if v_own + p_quantity > 10 then raise exception 'BUYER_LIMIT'; end if;
  insert into public.kb_orders (
    event_id, buyer_id, quantity, unit_price_xof, amount_xof, request_key, expires_at
  ) values (p_event_id, v_user, p_quantity, v_event.price_xof,
    p_quantity * v_event.price_xof, p_request_key, now() + interval '15 minutes')
  returning * into v_new;
  return jsonb_build_object('id', v_new.id, 'status', v_new.status,
    'amount_xof', v_new.amount_xof, 'expires_at', v_new.expires_at);
end;
$$;

-- 2) Confirmation exclusivement SERVER-TO-SERVER : le backend vérifie
-- statut, montant, monnaie ET référence de la commande AUPRÈS du PSP avant
-- d'invoquer cette fonction avec la clé service_role. Jamais depuis le navigateur.
create or replace function public.kb_confirm_verified_payment(
  p_order_id uuid, p_provider text, p_transaction_id text, p_amount_xof bigint
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_event_id uuid;
  v_order public.kb_orders%rowtype;
begin
  if nullif(btrim(p_provider), '') is null
     or nullif(btrim(p_transaction_id), '') is null then
    raise exception 'MISSING_PROVIDER_VERIFICATION';
  end if;
  select event_id into v_event_id from public.kb_orders where id = p_order_id;
  if v_event_id is null then raise exception 'ORDER_NOT_FOUND'; end if;
  -- Same lock order as kb_reserve: event first, then order.
  perform 1 from public.kb_events where id = v_event_id for update;
  select * into v_order from public.kb_orders where id = p_order_id for update;
  if v_order.status = 'paid' then
    if v_order.provider_name = p_provider
       and v_order.provider_transaction_id = p_transaction_id
       and v_order.amount_xof = p_amount_xof then return 'already_confirmed'; end if;
    raise exception 'PAYMENT_CONFLICT';
  end if;
  if v_order.status <> 'pending' then raise exception 'ORDER_NOT_PAYABLE'; end if;
  if v_order.amount_xof <> p_amount_xof then raise exception 'AMOUNT_MISMATCH'; end if;
  if v_order.expires_at <= now() then
    update public.kb_orders set status = 'refund_required' where id = p_order_id;
    return 'refund_required';
  end if;
  insert into public.kb_payment_receipts
    (order_id, provider_name, provider_transaction_id, amount_xof)
    values (p_order_id, p_provider, p_transaction_id, p_amount_xof);
  update public.kb_orders
    set status = 'paid', provider_name = p_provider,
        provider_transaction_id = p_transaction_id, paid_at = now()
    where id = p_order_id;
  insert into public.kb_tickets (order_id, event_id, buyer_id)
    select v_order.id, v_order.event_id, v_order.buyer_id
    from generate_series(1, v_order.quantity);
  return 'confirmed';
end;
$$;

-- 3) Scan atomique de QR par l'organisateur ou un membre du staff actif.
-- Deux scanners simultanés ne peuvent pas accepter le même billet.
create or replace function public.kb_scan(p_event_id uuid, p_code uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_ticket public.kb_tickets%rowtype;
  v_status text;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if not exists (
    select 1 from public.kb_events e where e.id = p_event_id and
      (e.organizer_id = v_user or exists (
        select 1 from public.kb_staff s where s.event_id = e.id
          and s.user_id = v_user and s.is_active
      ))
  ) then raise exception 'SCAN_FORBIDDEN' using errcode = '42501'; end if;
  select * into v_ticket from public.kb_tickets
    where event_id = p_event_id and code = p_code for update;
  if not found then
    v_status := 'not_found';
  elsif v_ticket.status = 'active' then
    update public.kb_tickets set status = 'used',
      scanned_at = now(), scanned_by = v_user where id = v_ticket.id;
    v_status := 'valid';
  else
    v_status := v_ticket.status;
  end if;
  insert into public.kb_scan_attempts (event_id, ticket_id, scanned_by, result)
    values (p_event_id, v_ticket.id, v_user, v_status);
  return jsonb_build_object('status', v_status, 'ticket_id', v_ticket.id);
end;
$$;

-- Security definer functions expose privileges if EXECUTE is left to PUBLIC.
revoke all on function public.kb_reserve(uuid, integer, uuid) from public, anon, authenticated;
revoke all on function public.kb_confirm_verified_payment(uuid, text, text, bigint)
  from public, anon, authenticated;
revoke all on function public.kb_scan(uuid, uuid) from public, anon, authenticated;
grant execute on function public.kb_reserve(uuid, integer, uuid) to authenticated;
grant execute on function public.kb_scan(uuid, uuid) to authenticated;
grant execute on function public.kb_confirm_verified_payment(uuid, text, text, bigint) to service_role;
