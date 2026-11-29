-- Phase 5 (Part 8): Incremental per-domain & per-day Cloud Sync for Luarly+.
--
-- Replaces the single-blob `user_cloud_backups` table with two compact, indexed tables
-- so multi-year accounts only transfer what actually changed (~1–3 KB per routine sync):
-- 1. `public.user_cloud_state`: one tiny row per lightweight domain
--    (schedule, goalPlans, templates, goalTypes, dailyProgress, xpLedger, wardrobe,
--     restMode, stepGoal) keyed by `(user_id, domain)`.
-- 2. `public.user_cloud_days`: one row per finished calendar day (`(user_id, day)`),
--    indexed by `(user_id, updated_at)` for cursor-based incremental pulls and
--    1-row uploads at midnight. Scales effortlessly to 10+ years of history.
--
-- Both tables enforce strict Luarly+ RLS via `public.user_has_lua_plus(auth.uid())`.

drop table if exists public.user_cloud_backups;

-- 1. Per-domain lightweight state (9 rows max per user).
create table if not exists public.user_cloud_state (
  user_id uuid not null references auth.users (id) on delete cascade,
  domain text not null check (
    domain in (
      'schedule',
      'goalPlans',
      'templates',
      'goalTypes',
      'dailyProgress',
      'xpLedger',
      'wardrobe',
      'restMode',
      'stepGoal'
    )
  ),
  schema_version integer not null default 1 check (schema_version >= 1),
  updated_at_ms bigint not null default 0 check (updated_at_ms >= 0),
  payload jsonb not null default '{}'::jsonb,
  last_device_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, domain)
);

drop trigger if exists user_cloud_state_touch on public.user_cloud_state;
create trigger user_cloud_state_touch
  before update on public.user_cloud_state
  for each row execute function public.touch_updated_at();

alter table public.user_cloud_state enable row level security;

revoke all on public.user_cloud_state from public, anon, authenticated;
grant select, insert, update, delete on public.user_cloud_state to authenticated;

drop policy if exists "Luarly+ users can read their own cloud state" on public.user_cloud_state;
create policy "Luarly+ users can read their own cloud state"
  on public.user_cloud_state for select to authenticated
  using (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  );

drop policy if exists "Luarly+ users can insert their own cloud state" on public.user_cloud_state;
create policy "Luarly+ users can insert their own cloud state"
  on public.user_cloud_state for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  );

drop policy if exists "Luarly+ users can update their own cloud state" on public.user_cloud_state;
create policy "Luarly+ users can update their own cloud state"
  on public.user_cloud_state for update to authenticated
  using (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  )
  with check (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  );

drop policy if exists "Luarly+ users can delete their own cloud state" on public.user_cloud_state;
create policy "Luarly+ users can delete their own cloud state"
  on public.user_cloud_state for delete to authenticated
  using (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  );

-- 2. Per-day incremental history (1 row per calendar day; scales to 10+ years).
create table if not exists public.user_cloud_days (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  payload jsonb not null,
  last_device_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

create index if not exists user_cloud_days_user_updated_idx
  on public.user_cloud_days (user_id, updated_at asc);

drop trigger if exists user_cloud_days_touch on public.user_cloud_days;
create trigger user_cloud_days_touch
  before update on public.user_cloud_days
  for each row execute function public.touch_updated_at();

alter table public.user_cloud_days enable row level security;

revoke all on public.user_cloud_days from public, anon, authenticated;
grant select, insert, update, delete on public.user_cloud_days to authenticated;

drop policy if exists "Luarly+ users can read their own cloud days" on public.user_cloud_days;
create policy "Luarly+ users can read their own cloud days"
  on public.user_cloud_days for select to authenticated
  using (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  );

drop policy if exists "Luarly+ users can insert their own cloud days" on public.user_cloud_days;
create policy "Luarly+ users can insert their own cloud days"
  on public.user_cloud_days for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  );

drop policy if exists "Luarly+ users can update their own cloud days" on public.user_cloud_days;
create policy "Luarly+ users can update their own cloud days"
  on public.user_cloud_days for update to authenticated
  using (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  )
  with check (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  );

drop policy if exists "Luarly+ users can delete their own cloud days" on public.user_cloud_days;
create policy "Luarly+ users can delete their own cloud days"
  on public.user_cloud_days for delete to authenticated
  using (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  );
