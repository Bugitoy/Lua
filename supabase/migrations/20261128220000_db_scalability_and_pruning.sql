-- Phase 5 (Part 8): Database scalability, missing indexes, single-pass arrival pin RPCs,
-- and automatic retention pruning for ephemeral social/log tables.
--
-- Improvements:
-- 1. Add `text_pattern_ops` prefix index on `profiles (lower(username))` so `search_profiles`
--    (`LIKE 'prefix%'`) uses an O(log N) index scan instead of a full table scan.
-- 2. Add missing composite indexes for 24h anti-spam checks (`reports`, `coop_invites`),
--    owner pin lookups (`arrival_pins`), and date/timestamp pruning scans.
-- 3. Add `public.prune_ephemeral_social_data()` to bound growth of ephemeral tables
--    (`arrival_pins`/`arrival_reactions`, `active_study_sessions`, `friend_request_log`,
--    `push_log`, `cheers`, `coop_bonuses`, `coop_invites`), triggered automatically via
--    advisory-locked 1% opportunistic pruning on writes (and daily via `pg_cron` if enabled).
-- 4. Collapse `list_friend_arrival_pins` and `list_my_arrival_pins` from 4–5 correlated
--    subqueries per pin into a single `LEFT JOIN LATERAL` aggregation + shared `my_blocks` CTE.

-- 1. Missing Scalability Indexes ----------------------------------------------

create index if not exists profiles_username_prefix_idx
  on public.profiles (lower(username) text_pattern_ops);

create index if not exists reports_reporter_created_idx
  on public.reports (reporter, created_at desc);

create index if not exists coop_invites_sender_created_idx
  on public.coop_invites (sender_id, created_at desc);

create index if not exists arrival_pins_user_day_idx
  on public.arrival_pins (user_id, day, arrived_at desc);

create index if not exists active_study_sessions_heartbeat_idx
  on public.active_study_sessions (heartbeat_at);

create index if not exists push_log_created_at_idx
  on public.push_log (created_at);

create index if not exists friend_request_log_created_at_idx
  on public.friend_request_log (created_at);

create index if not exists cheers_day_idx
  on public.cheers (day);

create index if not exists coop_bonuses_day_idx
  on public.coop_bonuses (day);

create index if not exists coop_invites_day_idx
  on public.coop_invites (day);

-- 2. Ephemeral Table Retention Pruning ----------------------------------------

create or replace function public.prune_ephemeral_social_data()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pins integer := 0;
  v_sessions integer := 0;
  v_req_logs integer := 0;
  v_push_logs integer := 0;
  v_cheers integer := 0;
  v_bonuses integer := 0;
  v_invites integer := 0;
begin
  -- Arrival pins are only queried for `day = today` (cascades to `arrival_reactions`).
  delete from public.arrival_pins
  where day < current_date - 7;
  get diagnostics v_pins = row_count;

  -- Active study sessions expire after 15 minutes without a heartbeat.
  delete from public.active_study_sessions
  where heartbeat_at < now() - interval '1 day';
  get diagnostics v_sessions = row_count;

  -- Friend request log is only checked over the trailing 24 hours.
  delete from public.friend_request_log
  where created_at < now() - interval '7 days';
  get diagnostics v_req_logs = row_count;

  -- Push log is only needed for hourly rate limits and recent event deduping.
  delete from public.push_log
  where created_at < now() - interval '30 days';
  get diagnostics v_push_logs = row_count;

  -- Cheers are only queried for today and unclaimed entries within 7 days.
  delete from public.cheers
  where day < current_date - 30;
  get diagnostics v_cheers = row_count;

  -- Co-op bonuses are only queried for today and unclaimed entries within 7 days.
  delete from public.coop_bonuses
  where day < current_date - 30;
  get diagnostics v_bonuses = row_count;

  -- Co-op invites are only queried for `day >= today` and 24h anti-spam checks.
  delete from public.coop_invites
  where day < current_date - 30
    and created_at < now() - interval '30 days';
  get diagnostics v_invites = row_count;

  return jsonb_build_object(
    'arrival_pins', v_pins,
    'active_study_sessions', v_sessions,
    'friend_request_log', v_req_logs,
    'push_log', v_push_logs,
    'cheers', v_cheers,
    'coop_bonuses', v_bonuses,
    'coop_invites', v_invites
  );
end;
$$;

revoke all on function public.prune_ephemeral_social_data() from public, anon, authenticated;
grant execute on function public.prune_ephemeral_social_data() to service_role;

-- Schedule daily pruning automatically when pg_cron is enabled on the project.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron')
     and exists (
       select 1
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'cron' and p.proname = 'schedule'
     )
  then
    if not exists (
      select 1 from cron.job where jobname = 'prune-ephemeral-social-data'
    ) then
      perform cron.schedule(
        'prune-ephemeral-social-data',
        '15 3 * * *',
        'select public.prune_ephemeral_social_data();'
      );
    end if;
  end if;
exception
  when others then
    -- Ignore if cron schema is unavailable or restricted; opportunistic pruning still runs.
    null;
end;
$$;

-- Trigger advisory-locked 1% opportunistic pruning from `publish_arrival_pin` so ephemeral
-- tables stay bounded even without pg_cron.
create or replace function public.publish_arrival_pin(
  p_day date,
  p_place_name text,
  p_latitude double precision,
  p_longitude double precision,
  p_arrived_at timestamptz default now(),
  p_goal_id text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  opted_in boolean;
  cleaned_name text := left(btrim(coalesce(p_place_name, '')), 120);
  cleaned_goal text := nullif(left(btrim(coalesce(p_goal_id, '')), 120), '');
  today_count integer;
  result_id uuid;
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  if cleaned_name = '' then
    return null;
  end if;
  if p_latitude < -90 or p_latitude > 90 or p_longitude < -180 or p_longitude > 180 then
    raise exception 'invalid coordinates';
  end if;

  select coalesce(
    (select fs.share_arrivals from public.friend_settings fs where fs.user_id = me),
    true
  ) into opted_in;

  if not opted_in then
    return null;
  end if;

  if cleaned_goal is not null then
    select ap.id into result_id
    from public.arrival_pins ap
    where ap.user_id = me
      and ap.day = p_day
      and ap.goal_id = cleaned_goal
    limit 1;

    if result_id is not null then
      update public.arrival_pins
      set place_name = cleaned_name,
          latitude = p_latitude,
          longitude = p_longitude,
          arrived_at = coalesce(p_arrived_at, now())
      where id = result_id;
      return result_id;
    end if;
  end if;

  select count(*) into today_count
  from public.arrival_pins ap
  where ap.user_id = me and ap.day = p_day;

  if today_count >= 25 then
    return null;
  end if;

  insert into public.arrival_pins (
    user_id, day, goal_id, place_name, latitude, longitude, arrived_at
  )
  values (
    me, p_day, cleaned_goal, cleaned_name, p_latitude, p_longitude, coalesce(p_arrived_at, now())
  )
  returning id into result_id;

  -- Opportunistic non-blocking retention cleanup (~1% of pin publishes).
  if random() < 0.01 and pg_try_advisory_xact_lock(hashtext('prune_ephemeral_social_data')) then
    perform public.prune_ephemeral_social_data();
  end if;

  return result_id;
end;
$$;

revoke execute on function public.publish_arrival_pin(date, text, double precision, double precision, timestamptz, text) from public, anon;
grant execute on function public.publish_arrival_pin(date, text, double precision, double precision, timestamptz, text) to authenticated;

-- 3. Single-Pass Lateral Aggregation for Arrival Pin RPCs ---------------------

drop function if exists public.list_friend_arrival_pins(date);

create function public.list_friend_arrival_pins(today date)
returns table (
  pin_id uuid,
  user_id uuid,
  username text,
  display_name text,
  look jsonb,
  xp integer,
  streak integer,
  health_ratio double precision,
  challenge_wins integer,
  is_plus boolean,
  place_name text,
  latitude double precision,
  longitude double precision,
  arrived_at timestamptz,
  heart_count integer,
  fire_count integer,
  clap_count integer,
  my_reaction text,
  reactors jsonb,
  today_steps integer,
  today_meters double precision,
  today_work_hours double precision,
  today_goals_done integer,
  today_goals_total integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with my_blocks as (
    select b.blocked as other_id from public.blocks b where b.blocker = auth.uid()
    union
    select b.blocker as other_id from public.blocks b where b.blocked = auth.uid()
  ),
  my_friends as (
    select
      case when f.requester = auth.uid() then f.addressee else f.requester end as friend_id
    from public.friendships f
    where f.status = 'accepted'
      and auth.uid() in (f.requester, f.addressee)
  )
  select
    ap.id as pin_id,
    p.id as user_id,
    p.username,
    p.display_name,
    p.look,
    p.xp,
    p.streak,
    p.health_ratio,
    p.challenge_wins,
    coalesce(p.is_plus, false) as is_plus,
    ap.place_name,
    ap.latitude,
    ap.longitude,
    ap.arrived_at,
    coalesce(rx.heart_count, 0)::integer as heart_count,
    coalesce(rx.fire_count, 0)::integer as fire_count,
    coalesce(rx.clap_count, 0)::integer as clap_count,
    rx.my_reaction,
    coalesce(rx.reactors, '[]'::jsonb) as reactors,
    coalesce(ds.steps, 0)::integer as today_steps,
    coalesce(ds.meters, 0)::double precision as today_meters,
    coalesce(ds.work_hours, 0)::double precision as today_work_hours,
    coalesce(ds.goals_done, 0)::integer as today_goals_done,
    coalesce(ds.goals_total, 0)::integer as today_goals_total
  from public.arrival_pins ap
  join my_friends mf on mf.friend_id = ap.user_id
  left join public.friend_settings fs on fs.user_id = ap.user_id
  join public.profiles p on p.id = ap.user_id
  left join public.daily_stats ds on ds.user_id = ap.user_id and ds.day = ap.day
  left join lateral (
    select
      count(*) filter (where ar.reaction = 'heart') as heart_count,
      count(*) filter (where ar.reaction = 'fire') as fire_count,
      count(*) filter (where ar.reaction = 'clap') as clap_count,
      max(ar.reaction) filter (where ar.user_id = auth.uid()) as my_reaction,
      jsonb_agg(
        jsonb_build_object(
          'user_id', rp.id,
          'username', rp.username,
          'display_name', rp.display_name,
          'look', rp.look,
          'is_plus', coalesce(rp.is_plus, false),
          'reaction', ar.reaction,
          'created_at', ar.created_at
        )
        order by ar.created_at desc
      ) as reactors
    from public.arrival_reactions ar
    join public.profiles rp on rp.id = ar.user_id
    where ar.pin_id = ap.id
      and not exists (select 1 from my_blocks mb where mb.other_id = ar.user_id)
  ) rx on true
  where ap.day = today
    and auth.uid() is not null
    and coalesce(fs.share_arrivals, true) = true
    and not exists (select 1 from my_blocks mb where mb.other_id = ap.user_id)
  order by ap.arrived_at desc;
$$;

revoke execute on function public.list_friend_arrival_pins(date) from public, anon;
grant execute on function public.list_friend_arrival_pins(date) to authenticated;

drop function if exists public.list_my_arrival_pins(date);

create function public.list_my_arrival_pins(today date)
returns table (
  pin_id uuid,
  goal_id text,
  place_name text,
  latitude double precision,
  longitude double precision,
  arrived_at timestamptz,
  heart_count integer,
  fire_count integer,
  clap_count integer,
  reactors jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with my_blocks as (
    select b.blocked as other_id from public.blocks b where b.blocker = auth.uid()
    union
    select b.blocker as other_id from public.blocks b where b.blocked = auth.uid()
  )
  select
    ap.id as pin_id,
    ap.goal_id,
    ap.place_name,
    ap.latitude,
    ap.longitude,
    ap.arrived_at,
    coalesce(rx.heart_count, 0)::integer as heart_count,
    coalesce(rx.fire_count, 0)::integer as fire_count,
    coalesce(rx.clap_count, 0)::integer as clap_count,
    coalesce(rx.reactors, '[]'::jsonb) as reactors
  from public.arrival_pins ap
  left join lateral (
    select
      count(*) filter (where ar.reaction = 'heart') as heart_count,
      count(*) filter (where ar.reaction = 'fire') as fire_count,
      count(*) filter (where ar.reaction = 'clap') as clap_count,
      jsonb_agg(
        jsonb_build_object(
          'user_id', rp.id,
          'username', rp.username,
          'display_name', rp.display_name,
          'look', rp.look,
          'is_plus', coalesce(rp.is_plus, false),
          'reaction', ar.reaction,
          'created_at', ar.created_at
        )
        order by ar.created_at desc
      ) as reactors
    from public.arrival_reactions ar
    join public.profiles rp on rp.id = ar.user_id
    where ar.pin_id = ap.id
      and not exists (select 1 from my_blocks mb where mb.other_id = ar.user_id)
  ) rx on true
  where ap.user_id = auth.uid()
    and ap.day = today
  order by ap.arrived_at desc;
$$;

revoke execute on function public.list_my_arrival_pins(date) from public, anon;
grant execute on function public.list_my_arrival_pins(date) to authenticated;
