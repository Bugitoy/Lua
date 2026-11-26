-- Phase 4: Billing infrastructure, Lua+ entitlements mirror, and promo code validation.
--
-- Security model:
-- - `public.user_entitlements` is written ONLY by `service_role` (the `revenuecat-webhook`
--   Edge Function). Authenticated clients can read only their own row.
-- - `public.profiles.is_plus` is a read-only public mirror kept in sync automatically by a
--   trigger on `public.user_entitlements`. Authenticated users CANNOT update `profiles.is_plus`
--   (column-level UPDATE grants on `profiles` intentionally exclude `is_plus`).
-- - `public.promo_codes` is private (no client SELECT). Clients validate a single code via
--   the `public.validate_promo_code(text)` RPC so campaign/creator codes cannot be enumerated.

-- 1. Public Lua+ badge flag on profiles (used for glowing usernames, leaderboards, co-op).
alter table public.profiles
  add column if not exists is_plus boolean not null default false;

-- 2. Authoritative per-user billing entitlement mirror populated by RevenueCat webhooks.
create table if not exists public.user_entitlements (
  user_id uuid primary key references auth.users (id) on delete cascade,
  is_plus boolean not null default false,
  plus_product_id text,
  plus_store text,
  plus_period_type text,
  plus_will_renew boolean not null default false,
  plus_expires_at timestamptz,
  plus_canceled_at timestamptz,
  ever_subscribed boolean not null default false,
  owned_costumes text[] not null default '{}'::text[],
  rc_app_user_id text,
  last_event_id text,
  last_event_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger user_entitlements_touch before update on public.user_entitlements
  for each row execute function public.touch_updated_at();

alter table public.user_entitlements enable row level security;

create policy "Users can read their own entitlements"
  on public.user_entitlements for select to authenticated
  using ((select auth.uid()) = user_id);

revoke all on public.user_entitlements from public, anon, authenticated;
grant select on public.user_entitlements to authenticated;

-- Keep `public.profiles.is_plus` synchronized whenever `user_entitlements` changes.
create or replace function public.sync_profile_is_plus()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active boolean;
begin
  v_active := new.is_plus
    and (new.plus_expires_at is null or new.plus_expires_at > now());

  update public.profiles
  set is_plus = v_active
  where id = new.user_id
    and is_plus is distinct from v_active;

  return new;
end;
$$;

drop trigger if exists user_entitlements_sync_profile on public.user_entitlements;
create trigger user_entitlements_sync_profile
  after insert or update on public.user_entitlements
  for each row execute function public.sync_profile_is_plus();

revoke all on function public.sync_profile_is_plus() from public, anon, authenticated;

-- Authoritative expiry-aware check for Phase 5 server features (Shared Streak freezes,
-- challenge/streak limits, Cloud Sync RLS).
create or replace function public.user_has_lua_plus(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_entitlements e
    where e.user_id = p_user_id
      and e.is_plus = true
      and (e.plus_expires_at is null or e.plus_expires_at > now())
  );
$$;

revoke all on function public.user_has_lua_plus(uuid) from public, anon;
grant execute on function public.user_has_lua_plus(uuid) to authenticated, service_role;

-- 3. Campaign / campus / creator promo codes that unlock the 50% off ($2.50) DDO offer.
create table if not exists public.promo_codes (
  code text primary key,
  offer_key text not null default 'promo_50_first_month',
  description text,
  max_redemptions integer,
  redemption_count integer not null default 0,
  starts_at timestamptz,
  expires_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint promo_codes_uppercase check (code = upper(btrim(code)) and char_length(code) between 3 and 32),
  constraint promo_codes_offer_key check (offer_key in ('promo_50_first_month', 'winback_50_month')),
  constraint promo_codes_counts check (redemption_count >= 0 and (max_redemptions is null or max_redemptions > 0))
);

alter table public.promo_codes enable row level security;
revoke all on public.promo_codes from public, anon, authenticated;

-- Validates a single promo code without exposing the promo_codes table.
create or replace function public.validate_promo_code(p_code text)
returns table (
  valid boolean,
  offer_key text,
  normalized_code text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '\s+', '', 'g'));
  v_row record;
begin
  if char_length(v_code) < 3 or char_length(v_code) > 32 then
    return query select false, null::text, null::text;
    return;
  end if;

  select c.code, c.offer_key, c.max_redemptions, c.redemption_count, c.starts_at, c.expires_at, c.active
  into v_row
  from public.promo_codes c
  where c.code = v_code;

  if not found
    or not v_row.active
    or (v_row.starts_at is not null and v_row.starts_at > now())
    or (v_row.expires_at is not null and v_row.expires_at <= now())
    or (v_row.max_redemptions is not null and v_row.redemption_count >= v_row.max_redemptions)
  then
    return query select false, null::text, null::text;
    return;
  end if;

  return query select true, v_row.offer_key, v_row.code;
end;
$$;

revoke all on function public.validate_promo_code(text) from public;
grant execute on function public.validate_promo_code(text) to anon, authenticated, service_role;
