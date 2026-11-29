-- Phase 5 (Part 8): Luarly+ Cloud Storage & Multi-Device Sync.
--
-- Security & gating model:
-- - `public.user_cloud_backups` stores one versioned, per-domain JSONB snapshot per
--   Luarly+ user (today's schedule, future/repeating goal plans, 1-tap schedule templates,
--   custom goal types, day history, daily progress/health/lifetime totals, XP ledger,
--   wardrobe/equipped items, Rest Mode state, and custom daily step goal).
-- - Row-Level Security enforces BOTH ownership (`auth.uid() = user_id`) AND an active
--   Luarly+ entitlement (`public.user_has_lua_plus(auth.uid())`) on every operation.
-- - If a user cancels Luarly+ and their subscription expires, RLS cleanly pauses cloud
--   reads/writes without deleting their existing backup row or any local phone data.
--   Re-subscribing later resumes access to their preserved backup automatically.

create table if not exists public.user_cloud_backups (
  user_id uuid primary key references auth.users (id) on delete cascade,
  schema_version integer not null default 1 check (schema_version >= 1),
  payload jsonb not null default '{}'::jsonb,
  last_device_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists user_cloud_backups_touch on public.user_cloud_backups;
create trigger user_cloud_backups_touch
  before update on public.user_cloud_backups
  for each row execute function public.touch_updated_at();

alter table public.user_cloud_backups enable row level security;

revoke all on public.user_cloud_backups from public, anon, authenticated;
grant select, insert, update, delete on public.user_cloud_backups to authenticated;

drop policy if exists "Luarly+ users can read their own cloud backup" on public.user_cloud_backups;
create policy "Luarly+ users can read their own cloud backup"
  on public.user_cloud_backups for select to authenticated
  using (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  );

drop policy if exists "Luarly+ users can insert their own cloud backup" on public.user_cloud_backups;
create policy "Luarly+ users can insert their own cloud backup"
  on public.user_cloud_backups for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  );

drop policy if exists "Luarly+ users can update their own cloud backup" on public.user_cloud_backups;
create policy "Luarly+ users can update their own cloud backup"
  on public.user_cloud_backups for update to authenticated
  using (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  )
  with check (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  );

drop policy if exists "Luarly+ users can delete their own cloud backup" on public.user_cloud_backups;
create policy "Luarly+ users can delete their own cloud backup"
  on public.user_cloud_backups for delete to authenticated
  using (
    (select auth.uid()) = user_id
    and public.user_has_lua_plus((select auth.uid()))
  );
