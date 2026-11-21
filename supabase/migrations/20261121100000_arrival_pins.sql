-- Stage 3: Friends on the Map (opt-in arrival pins, one-tap reactions,
-- reactor lists, and pin_reaction push notification support).

-- 1. Opt-out setting on friend_settings (on by default) -----------------------

alter table public.friend_settings
  add column if not exists share_arrivals boolean not null default true;

grant update (share_arrivals) on public.friend_settings to authenticated;

-- 2. Allow 'pin_reaction' in push_log.kind ------------------------------------

alter table public.push_log
  drop constraint if exists push_log_kind;

alter table public.push_log
  add constraint push_log_kind check (
    kind in (
      'friend_request',
      'friend_accepted',
      'cheer',
      'challenge',
      'shared_streak_warning',
      'pin_reaction'
    )
  );

-- 3. Arrival pins & reactions tables ------------------------------------------

create table if not exists public.arrival_pins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  day date not null,
  goal_id text,
  place_name text not null,
  latitude double precision not null,
  longitude double precision not null,
  arrived_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint arrival_pins_place_name_len check (char_length(place_name) between 1 and 120),
  constraint arrival_pins_lat_range check (latitude between -90 and 90),
  constraint arrival_pins_lng_range check (longitude between -180 and 180)
);

create index if not exists arrival_pins_day_user_idx
  on public.arrival_pins (day, user_id, arrived_at desc);

create unique index if not exists arrival_pins_user_day_goal_uidx
  on public.arrival_pins (user_id, day, goal_id)
  where goal_id is not null;

create table if not exists public.arrival_reactions (
  pin_id uuid not null references public.arrival_pins (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  reaction text not null,
  created_at timestamptz not null default now(),
  primary key (pin_id, user_id),
  constraint arrival_reactions_valid check (reaction in ('heart', 'fire', 'clap'))
);

create index if not exists arrival_reactions_pin_idx
  on public.arrival_reactions (pin_id, created_at desc);

alter table public.arrival_pins enable row level security;
alter table public.arrival_reactions enable row level security;
revoke all on public.arrival_pins, public.arrival_reactions from anon, authenticated;

-- 4. RPC: publish an arrival pin (enforces share_arrivals opt-in) -------------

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

  return result_id;
end;
$$;

revoke execute on function public.publish_arrival_pin(date, text, double precision, double precision, timestamptz, text) from public, anon;
grant execute on function public.publish_arrival_pin(date, text, double precision, double precision, timestamptz, text) to authenticated;

-- 5. RPC: clear caller's pins for today (used when turning Map arrivals off) --

create or replace function public.clear_today_arrival_pins(p_day date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  removed integer;
begin
  if me is null then
    raise exception 'not signed in';
  end if;

  delete from public.arrival_pins
  where user_id = me and day = p_day;

  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke execute on function public.clear_today_arrival_pins(date) from public, anon;
grant execute on function public.clear_today_arrival_pins(date) to authenticated;

-- 6. RPC: list friends' arrival pins for today (with counts & reactors) -------

create or replace function public.list_friend_arrival_pins(today date)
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
  with my_friends as (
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
    ap.place_name,
    ap.latitude,
    ap.longitude,
    ap.arrived_at,
    coalesce((
      select count(*)::integer from public.arrival_reactions ar
      where ar.pin_id = ap.id and ar.reaction = 'heart'
        and not exists (
          select 1 from public.blocks b
          where (b.blocker = auth.uid() and b.blocked = ar.user_id)
             or (b.blocker = ar.user_id and b.blocked = auth.uid())
        )
    ), 0) as heart_count,
    coalesce((
      select count(*)::integer from public.arrival_reactions ar
      where ar.pin_id = ap.id and ar.reaction = 'fire'
        and not exists (
          select 1 from public.blocks b
          where (b.blocker = auth.uid() and b.blocked = ar.user_id)
             or (b.blocker = ar.user_id and b.blocked = auth.uid())
        )
    ), 0) as fire_count,
    coalesce((
      select count(*)::integer from public.arrival_reactions ar
      where ar.pin_id = ap.id and ar.reaction = 'clap'
        and not exists (
          select 1 from public.blocks b
          where (b.blocker = auth.uid() and b.blocked = ar.user_id)
             or (b.blocker = ar.user_id and b.blocked = auth.uid())
        )
    ), 0) as clap_count,
    (
      select ar.reaction from public.arrival_reactions ar
      where ar.pin_id = ap.id and ar.user_id = auth.uid()
      limit 1
    ) as my_reaction,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'user_id', rp.id,
          'username', rp.username,
          'display_name', rp.display_name,
          'look', rp.look,
          'reaction', ar.reaction,
          'created_at', ar.created_at
        )
        order by ar.created_at desc
      )
      from public.arrival_reactions ar
      join public.profiles rp on rp.id = ar.user_id
      where ar.pin_id = ap.id
        and not exists (
          select 1 from public.blocks b
          where (b.blocker = auth.uid() and b.blocked = ar.user_id)
             or (b.blocker = ar.user_id and b.blocked = auth.uid())
        )
    ), '[]'::jsonb) as reactors,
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
  where ap.day = today
    and coalesce(fs.share_arrivals, true) = true
    and not exists (
      select 1 from public.blocks b
      where (b.blocker = auth.uid() and b.blocked = ap.user_id)
         or (b.blocker = ap.user_id and b.blocked = auth.uid())
    )
  order by ap.arrived_at desc;
$$;

revoke execute on function public.list_friend_arrival_pins(date) from public, anon;
grant execute on function public.list_friend_arrival_pins(date) to authenticated;

-- 7. RPC: list caller's own arrival pins for today (with counts & reactors) ---

create or replace function public.list_my_arrival_pins(today date)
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
  select
    ap.id as pin_id,
    ap.goal_id,
    ap.place_name,
    ap.latitude,
    ap.longitude,
    ap.arrived_at,
    coalesce((
      select count(*)::integer from public.arrival_reactions ar
      where ar.pin_id = ap.id and ar.reaction = 'heart'
        and not exists (
          select 1 from public.blocks b
          where (b.blocker = auth.uid() and b.blocked = ar.user_id)
             or (b.blocker = ar.user_id and b.blocked = auth.uid())
        )
    ), 0) as heart_count,
    coalesce((
      select count(*)::integer from public.arrival_reactions ar
      where ar.pin_id = ap.id and ar.reaction = 'fire'
        and not exists (
          select 1 from public.blocks b
          where (b.blocker = auth.uid() and b.blocked = ar.user_id)
             or (b.blocker = ar.user_id and b.blocked = auth.uid())
        )
    ), 0) as fire_count,
    coalesce((
      select count(*)::integer from public.arrival_reactions ar
      where ar.pin_id = ap.id and ar.reaction = 'clap'
        and not exists (
          select 1 from public.blocks b
          where (b.blocker = auth.uid() and b.blocked = ar.user_id)
             or (b.blocker = ar.user_id and b.blocked = auth.uid())
        )
    ), 0) as clap_count,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'user_id', rp.id,
          'username', rp.username,
          'display_name', rp.display_name,
          'look', rp.look,
          'reaction', ar.reaction,
          'created_at', ar.created_at
        )
        order by ar.created_at desc
      )
      from public.arrival_reactions ar
      join public.profiles rp on rp.id = ar.user_id
      where ar.pin_id = ap.id
        and not exists (
          select 1 from public.blocks b
          where (b.blocker = auth.uid() and b.blocked = ar.user_id)
             or (b.blocker = ar.user_id and b.blocked = auth.uid())
        )
    ), '[]'::jsonb) as reactors
  from public.arrival_pins ap
  where ap.user_id = auth.uid()
    and ap.day = today
  order by ap.arrived_at desc;
$$;

revoke execute on function public.list_my_arrival_pins(date) from public, anon;
grant execute on function public.list_my_arrival_pins(date) to authenticated;

-- 8. RPC: toggle / switch reaction on a friend's arrival pin ------------------

create or replace function public.react_to_arrival_pin(
  p_pin_id uuid,
  p_reaction text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  owner_id uuid;
  existing_reaction text;
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  if p_reaction not in ('heart', 'fire', 'clap') then
    raise exception 'invalid reaction';
  end if;

  select ap.user_id into owner_id
  from public.arrival_pins ap
  where ap.id = p_pin_id;

  if owner_id is null then
    raise exception 'pin not found';
  end if;
  if owner_id = me then
    raise exception 'cannot react to own pin';
  end if;

  if exists (
    select 1 from public.blocks b
    where (b.blocker = me and b.blocked = owner_id)
       or (b.blocker = owner_id and b.blocked = me)
  ) then
    raise exception 'blocked';
  end if;

  if not exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester = me and f.addressee = owner_id)
        or (f.requester = owner_id and f.addressee = me))
  ) then
    raise exception 'not friends';
  end if;

  select ar.reaction into existing_reaction
  from public.arrival_reactions ar
  where ar.pin_id = p_pin_id and ar.user_id = me;

  if existing_reaction = p_reaction then
    delete from public.arrival_reactions
    where pin_id = p_pin_id and user_id = me;
    return null;
  end if;

  insert into public.arrival_reactions (pin_id, user_id, reaction, created_at)
  values (p_pin_id, me, p_reaction, now())
  on conflict (pin_id, user_id)
  do update set reaction = excluded.reaction, created_at = now();

  return p_reaction;
end;
$$;

revoke execute on function public.react_to_arrival_pin(uuid, text) from public, anon;
grant execute on function public.react_to_arrival_pin(uuid, text) to authenticated;

-- 9. Include today_steps on get_friend_card for side-by-side comparison -------

drop function if exists public.get_friend_card(uuid, date);

create function public.get_friend_card(target uuid, today date)
returns table (
  id uuid,
  username text,
  display_name text,
  look jsonb,
  xp integer,
  streak integer,
  health_ratio double precision,
  challenge_wins integer,
  today_goals_done integer,
  today_goals_total integer,
  today_steps integer,
  today_meters double precision,
  today_work_hours double precision,
  cheered_today boolean,
  cheers_received_today integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.id,
    p.username,
    p.display_name,
    p.look,
    p.xp,
    p.streak,
    p.health_ratio,
    p.challenge_wins,
    coalesce(d.goals_done, 0) as today_goals_done,
    coalesce(d.goals_total, 0) as today_goals_total,
    coalesce(d.steps, 0) as today_steps,
    coalesce(d.meters, 0) as today_meters,
    coalesce(d.work_hours, 0) as today_work_hours,
    exists (
      select 1 from public.cheers c
      where c.sender_id = auth.uid()
        and c.recipient_id = p.id
        and c.day = today
    ) as cheered_today,
    (
      select count(*)::integer from public.cheers c
      where c.recipient_id = p.id
        and c.day = today
    ) as cheers_received_today
  from public.profiles p
  left join public.daily_stats d
    on d.user_id = p.id and d.day = today
  where p.id = target
    and auth.uid() is not null
    and not public.blocked_between(auth.uid(), p.id)
    and exists (
      select 1 from public.friendships f
      where f.status = 'accepted'
        and ((f.requester = auth.uid() and f.addressee = p.id)
          or (f.addressee = auth.uid() and f.requester = p.id))
    );
$$;

revoke execute on function public.get_friend_card(uuid, date) from public, anon;
grant execute on function public.get_friend_card(uuid, date) to authenticated;
