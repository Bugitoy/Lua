-- Stage 4: Co-op Goals, Walk-Together Bonus & Co-op Work/Study Sessions.
-- Adds:
--   1. Pure SQL haversine distance helper (meters).
--   2. `coop_goals` preference column on `notification_settings` and
--      `coop_invite` / `coop_bonus` kinds in `push_log`.
--   3. `coop_invites` table + create/respond/cancel/list RPCs.
--   4. `coop_bonuses` table + server-side 100 m / 15-min proximity matching
--      (`check_coop_bonuses`) & incoming bonus claiming (`claim_incoming_coop_bonuses`).
--   5. `active_study_sessions` table + heartbeat/end/nearby RPCs so friends
--      studying or checked in within 100 m see each other's Luas and unlock
--      the +15% co-op XP boost.

-- 1. Haversine distance helper (meters) ---------------------------------------

create or replace function public.haversine_meters(
  lat1 double precision,
  lng1 double precision,
  lat2 double precision,
  lng2 double precision
)
returns double precision
language sql
immutable
set search_path = ''
as $$
  select 6371000.0 * 2.0 * asin(
    least(
      1.0,
      sqrt(
        power(sin(radians((lat2 - lat1) / 2.0)), 2) +
        cos(radians(lat1)) * cos(radians(lat2)) *
        power(sin(radians((lng2 - lng1) / 2.0)), 2)
      )
    )
  );
$$;

-- 2. Notification preference & push_log kinds ---------------------------------

alter table public.notification_settings
  add column if not exists coop_goals boolean not null default true;

grant update (coop_goals) on public.notification_settings to authenticated;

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
      'pin_reaction',
      'coop_invite',
      'coop_bonus'
    )
  );

-- 3. Co-op goal invites table -------------------------------------------------

create table if not exists public.coop_invites (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  day date not null,
  title text not null,
  place_name text not null,
  latitude double precision not null,
  longitude double precision not null,
  scheduled_time text,
  scheduled_minutes integer,
  theme_key text,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint coop_invites_not_self check (sender_id <> recipient_id),
  constraint coop_invites_title_len check (char_length(title) between 1 and 120),
  constraint coop_invites_place_len check (char_length(place_name) between 1 and 120),
  constraint coop_invites_lat_range check (latitude between -90 and 90),
  constraint coop_invites_lng_range check (longitude between -180 and 180),
  constraint coop_invites_minutes_range check (
    scheduled_minutes is null or scheduled_minutes between 0 and 1439
  ),
  constraint coop_invites_status check (status in ('pending', 'accepted', 'declined'))
);

create index if not exists coop_invites_recipient_status_idx
  on public.coop_invites (recipient_id, status, day desc);

create index if not exists coop_invites_sender_day_idx
  on public.coop_invites (sender_id, day desc);

alter table public.coop_invites enable row level security;
revoke all on public.coop_invites from anon, authenticated;

-- 4. Co-op bonuses table (coop_goal +50 XP, walk_together +35 XP) -------------

create table if not exists public.coop_bonuses (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  friend_id uuid not null references public.profiles (id) on delete cascade,
  day date not null,
  kind text not null,
  place_name text not null,
  pin_id uuid references public.arrival_pins (id) on delete set null,
  xp integer not null,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint coop_bonuses_not_self check (recipient_id <> friend_id),
  constraint coop_bonuses_kind check (kind in ('coop_goal', 'walk_together')),
  constraint coop_bonuses_xp_pos check (xp > 0 and xp <= 100),
  constraint coop_bonuses_once_per_pair_day_kind unique (recipient_id, friend_id, day, kind)
);

create index if not exists coop_bonuses_recipient_unclaimed_idx
  on public.coop_bonuses (recipient_id, created_at desc)
  where claimed_at is null;

create index if not exists coop_bonuses_recipient_day_idx
  on public.coop_bonuses (recipient_id, day);

alter table public.coop_bonuses enable row level security;
revoke all on public.coop_bonuses from anon, authenticated;

-- 5. Active study sessions presence table -------------------------------------

create table if not exists public.active_study_sessions (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  day date not null,
  place_name text not null,
  latitude double precision not null,
  longitude double precision not null,
  mode text not null,
  started_at timestamptz not null default now(),
  heartbeat_at timestamptz not null default now(),
  constraint active_study_place_len check (char_length(place_name) between 1 and 120),
  constraint active_study_lat_range check (latitude between -90 and 90),
  constraint active_study_lng_range check (longitude between -180 and 180),
  constraint active_study_mode check (mode in ('work', 'typed', 'untyped'))
);

create index if not exists active_study_sessions_day_heartbeat_idx
  on public.active_study_sessions (day, heartbeat_at desc);

alter table public.active_study_sessions enable row level security;
revoke all on public.active_study_sessions from anon, authenticated;

-- Also clear active study presence when user turns off Map arrivals sharing.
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

  delete from public.active_study_sessions
  where user_id = me;

  return removed;
end;
$$;

-- 6. RPCs: Co-op goal invites -------------------------------------------------

create or replace function public.create_coop_invite(
  p_recipient uuid,
  p_day date,
  p_title text,
  p_place_name text,
  p_latitude double precision,
  p_longitude double precision,
  p_scheduled_time text default null,
  p_scheduled_minutes integer default null,
  p_theme_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  cleaned_title text := left(btrim(coalesce(p_title, '')), 120);
  cleaned_place text := left(btrim(coalesce(p_place_name, '')), 120);
  cleaned_time text := nullif(left(btrim(coalesce(p_scheduled_time, '')), 32), '');
  cleaned_theme text := nullif(left(btrim(coalesce(p_theme_key, '')), 40), '');
  sent_recently integer;
  existing_id uuid;
  created_id uuid;
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  if p_recipient is null or p_recipient = me then
    return jsonb_build_object('status', 'not_friends');
  end if;
  if cleaned_title = '' or cleaned_place = '' then
    raise exception 'invalid goal details';
  end if;
  if p_latitude < -90 or p_latitude > 90 or p_longitude < -180 or p_longitude > 180 then
    raise exception 'invalid coordinates';
  end if;
  if p_scheduled_minutes is not null and (p_scheduled_minutes < 0 or p_scheduled_minutes > 1439) then
    raise exception 'invalid time';
  end if;

  if public.blocked_between(me, p_recipient) then
    return jsonb_build_object('status', 'not_friends');
  end if;

  if not exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester = me and f.addressee = p_recipient)
        or (f.addressee = me and f.requester = p_recipient))
  ) then
    return jsonb_build_object('status', 'not_friends');
  end if;

  -- Prevent duplicate active invite to the same friend for the same spot/goal/day.
  select ci.id into existing_id
  from public.coop_invites ci
  where ci.sender_id = me
    and ci.recipient_id = p_recipient
    and ci.day = p_day
    and ci.status in ('pending', 'accepted')
    and lower(ci.title) = lower(cleaned_title)
    and public.haversine_meters(ci.latitude, ci.longitude, p_latitude, p_longitude) <= 100.0
  limit 1;

  if existing_id is not null then
    return jsonb_build_object('status', 'already_invited', 'invite_id', existing_id);
  end if;

  -- Daily anti-spam cap: at most 20 co-op invites per sender per 24 hours.
  select count(*) into sent_recently
  from public.coop_invites ci
  where ci.sender_id = me
    and ci.created_at > now() - interval '24 hours';

  if sent_recently >= 20 then
    return jsonb_build_object('status', 'limit');
  end if;

  insert into public.coop_invites (
    sender_id,
    recipient_id,
    day,
    title,
    place_name,
    latitude,
    longitude,
    scheduled_time,
    scheduled_minutes,
    theme_key
  )
  values (
    me,
    p_recipient,
    p_day,
    cleaned_title,
    cleaned_place,
    p_latitude,
    p_longitude,
    cleaned_time,
    p_scheduled_minutes,
    cleaned_theme
  )
  returning id into created_id;

  return jsonb_build_object('status', 'created', 'invite_id', created_id);
end;
$$;

revoke execute on function public.create_coop_invite(uuid, date, text, text, double precision, double precision, text, integer, text) from public, anon;
grant execute on function public.create_coop_invite(uuid, date, text, text, double precision, double precision, text, integer, text) to authenticated;

create or replace function public.respond_coop_invite(
  p_invite_id uuid,
  p_accept boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  inv public.coop_invites%rowtype;
  next_status text := case when p_accept then 'accepted' else 'declined' end;
begin
  if me is null then
    raise exception 'not signed in';
  end if;

  select * into inv
  from public.coop_invites ci
  where ci.id = p_invite_id
    and ci.recipient_id = me
  for update;

  if inv.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;

  if inv.status <> 'pending' then
    return jsonb_build_object('status', inv.status);
  end if;

  if public.blocked_between(me, inv.sender_id) or not exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester = me and f.addressee = inv.sender_id)
        or (f.addressee = me and f.requester = inv.sender_id))
  ) then
    return jsonb_build_object('status', 'not_friends');
  end if;

  update public.coop_invites
  set status = next_status,
      responded_at = now()
  where id = inv.id;

  return jsonb_build_object(
    'status', next_status,
    'invite_id', inv.id,
    'sender_id', inv.sender_id,
    'day', inv.day,
    'title', inv.title,
    'place_name', inv.place_name,
    'latitude', inv.latitude,
    'longitude', inv.longitude,
    'scheduled_time', inv.scheduled_time,
    'scheduled_minutes', inv.scheduled_minutes,
    'theme_key', inv.theme_key
  );
end;
$$;

revoke execute on function public.respond_coop_invite(uuid, boolean) from public, anon;
grant execute on function public.respond_coop_invite(uuid, boolean) to authenticated;

create or replace function public.cancel_coop_invite(p_invite_id uuid)
returns boolean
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

  delete from public.coop_invites
  where id = p_invite_id
    and sender_id = me
    and status = 'pending';

  get diagnostics removed = row_count;
  return removed > 0;
end;
$$;

revoke execute on function public.cancel_coop_invite(uuid) from public, anon;
grant execute on function public.cancel_coop_invite(uuid) to authenticated;

create or replace function public.list_coop_invites(today date)
returns table (
  id uuid,
  is_sender boolean,
  day date,
  title text,
  place_name text,
  latitude double precision,
  longitude double precision,
  scheduled_time text,
  scheduled_minutes integer,
  theme_key text,
  status text,
  created_at timestamptz,
  friend_id uuid,
  friend_username text,
  friend_display_name text,
  friend_look jsonb,
  friend_xp integer,
  friend_streak integer,
  friend_health_ratio double precision,
  friend_challenge_wins integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    ci.id,
    (ci.sender_id = auth.uid()) as is_sender,
    ci.day,
    ci.title,
    ci.place_name,
    ci.latitude,
    ci.longitude,
    ci.scheduled_time,
    ci.scheduled_minutes,
    ci.theme_key,
    ci.status,
    ci.created_at,
    p.id as friend_id,
    p.username as friend_username,
    p.display_name as friend_display_name,
    p.look as friend_look,
    p.xp as friend_xp,
    p.streak as friend_streak,
    p.health_ratio as friend_health_ratio,
    p.challenge_wins as friend_challenge_wins
  from public.coop_invites ci
  join public.profiles p
    on p.id = case when ci.sender_id = auth.uid() then ci.recipient_id else ci.sender_id end
  where auth.uid() is not null
    and auth.uid() in (ci.sender_id, ci.recipient_id)
    and ci.day >= today
    and ci.status in ('pending', 'accepted')
    and not public.blocked_between(auth.uid(), p.id)
    and exists (
      select 1 from public.friendships f
      where f.status = 'accepted'
        and ((f.requester = auth.uid() and f.addressee = p.id)
          or (f.addressee = auth.uid() and f.requester = p.id))
    )
  order by
    case when ci.recipient_id = auth.uid() and ci.status = 'pending' then 0
         when ci.status = 'pending' then 1
         else 2 end,
    ci.day asc,
    ci.scheduled_minutes asc nulls last,
    ci.created_at desc;
$$;

revoke execute on function public.list_coop_invites(date) from public, anon;
grant execute on function public.list_coop_invites(date) to authenticated;

-- 7. RPCs: Proximity matching for Co-op Goal (+50 XP) & Walk-Together (+35 XP) -

create or replace function public.check_coop_bonuses(p_pin_id uuid)
returns table (
  bonus_id uuid,
  friend_id uuid,
  friend_username text,
  friend_display_name text,
  friend_look jsonb,
  place_name text,
  kind text,
  xp integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  my_pin public.arrival_pins%rowtype;
  rec record;
  my_pairs_today integer;
  friend_pairs_today integer;
  inserted_id uuid;
  coop_xp constant integer := 50;
  walk_xp constant integer := 35;
  max_pairs_per_day constant integer := 5;
begin
  if me is null then
    raise exception 'not signed in';
  end if;

  select * into my_pin
  from public.arrival_pins ap
  where ap.id = p_pin_id
    and ap.user_id = me;

  if my_pin.id is null then
    return;
  end if;

  -- Respect caller's sharing preference.
  if coalesce(
    (select fs.share_arrivals from public.friend_settings fs where fs.user_id = me),
    true
  ) = false then
    return;
  end if;

  -- Match accepted, non-blocked friends who arrived within 100 m on the same day.
  -- Pick the closest-in-time pin per friend.
  for rec in
    select distinct on (fp.user_id)
      fp.user_id as other_id,
      fp.id as other_pin_id,
      fp.arrived_at as other_arrived_at,
      fp.place_name as other_place_name,
      p.username,
      coalesce(nullif(btrim(p.display_name), ''), p.username) as display_name,
      p.look,
      abs(extract(epoch from (my_pin.arrived_at - fp.arrived_at))) as diff_seconds
    from public.arrival_pins fp
    join public.friendships f
      on f.status = 'accepted'
     and ((f.requester = me and f.addressee = fp.user_id)
       or (f.addressee = me and f.requester = fp.user_id))
    left join public.friend_settings fs on fs.user_id = fp.user_id
    join public.profiles p on p.id = fp.user_id
    where fp.day = my_pin.day
      and fp.user_id <> me
      and coalesce(fs.share_arrivals, true) = true
      and not public.blocked_between(me, fp.user_id)
      and public.haversine_meters(my_pin.latitude, my_pin.longitude, fp.latitude, fp.longitude) <= 100.0
    order by fp.user_id, abs(extract(epoch from (my_pin.arrived_at - fp.arrived_at))) asc
  loop
    -- Daily cap check for caller (at most 5 distinct friends/day).
    select count(distinct cb.friend_id) into my_pairs_today
    from public.coop_bonuses cb
    where cb.recipient_id = me
      and cb.day = my_pin.day
      and cb.friend_id <> rec.other_id;

    -- Daily cap check for friend.
    select count(distinct cb.friend_id) into friend_pairs_today
    from public.coop_bonuses cb
    where cb.recipient_id = rec.other_id
      and cb.day = my_pin.day
      and cb.friend_id <> me;

    -- 1) Co-op goal bonus (+50 XP): same place within 100 m on the same day.
    if my_pairs_today < max_pairs_per_day then
      inserted_id := null;
      insert into public.coop_bonuses (
        recipient_id, friend_id, day, kind, place_name, pin_id, xp, claimed_at
      )
      values (
        me, rec.other_id, my_pin.day, 'coop_goal', my_pin.place_name, my_pin.id, coop_xp, now()
      )
      on conflict on constraint coop_bonuses_once_per_pair_day_kind do nothing
      returning id into inserted_id;

      if inserted_id is not null then
        bonus_id := inserted_id;
        friend_id := rec.other_id;
        friend_username := rec.username;
        friend_display_name := rec.display_name;
        friend_look := rec.look;
        place_name := my_pin.place_name;
        kind := 'coop_goal';
        xp := coop_xp;
        return next;
      end if;
    end if;

    if friend_pairs_today < max_pairs_per_day then
      insert into public.coop_bonuses (
        recipient_id, friend_id, day, kind, place_name, pin_id, xp, claimed_at
      )
      values (
        rec.other_id, me, my_pin.day, 'coop_goal', rec.other_place_name, rec.other_pin_id, coop_xp, null
      )
      on conflict on constraint coop_bonuses_once_per_pair_day_kind do nothing;
    end if;

    -- 2) Walk-together bonus (+35 XP): both arrived within 15 minutes (900 s).
    if rec.diff_seconds <= 900.0 then
      if my_pairs_today < max_pairs_per_day then
        inserted_id := null;
        insert into public.coop_bonuses (
          recipient_id, friend_id, day, kind, place_name, pin_id, xp, claimed_at
        )
        values (
          me, rec.other_id, my_pin.day, 'walk_together', my_pin.place_name, my_pin.id, walk_xp, now()
        )
        on conflict on constraint coop_bonuses_once_per_pair_day_kind do nothing
        returning id into inserted_id;

        if inserted_id is not null then
          bonus_id := inserted_id;
          friend_id := rec.other_id;
          friend_username := rec.username;
          friend_display_name := rec.display_name;
          friend_look := rec.look;
          place_name := my_pin.place_name;
          kind := 'walk_together';
          xp := walk_xp;
          return next;
        end if;
      end if;

      if friend_pairs_today < max_pairs_per_day then
        insert into public.coop_bonuses (
          recipient_id, friend_id, day, kind, place_name, pin_id, xp, claimed_at
        )
        values (
          rec.other_id, me, my_pin.day, 'walk_together', rec.other_place_name, rec.other_pin_id, walk_xp, null
        )
        on conflict on constraint coop_bonuses_once_per_pair_day_kind do nothing;
      end if;
    end if;
  end loop;
end;
$$;

revoke execute on function public.check_coop_bonuses(uuid) from public, anon;
grant execute on function public.check_coop_bonuses(uuid) to authenticated;

create or replace function public.claim_incoming_coop_bonuses()
returns table (
  bonus_id uuid,
  friend_id uuid,
  friend_username text,
  friend_display_name text,
  friend_look jsonb,
  place_name text,
  kind text,
  xp integer,
  day date
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not signed in';
  end if;

  return query
    with claimed as (
      update public.coop_bonuses cb
      set claimed_at = now()
      where cb.recipient_id = me
        and cb.claimed_at is null
      returning cb.id, cb.friend_id, cb.place_name, cb.kind, cb.xp, cb.day, cb.created_at
    )
    select
      cl.id as bonus_id,
      cl.friend_id,
      p.username as friend_username,
      coalesce(nullif(btrim(p.display_name), ''), p.username) as friend_display_name,
      p.look as friend_look,
      cl.place_name,
      cl.kind,
      cl.xp,
      cl.day
    from claimed cl
    join public.profiles p on p.id = cl.friend_id
    where cl.created_at > now() - interval '7 days'
    order by cl.created_at desc;
end;
$$;

revoke execute on function public.claim_incoming_coop_bonuses() from public, anon;
grant execute on function public.claim_incoming_coop_bonuses() to authenticated;

-- 8. RPCs: Active co-op work/study sessions -----------------------------------

create or replace function public.upsert_study_session(
  p_day date,
  p_place_name text,
  p_latitude double precision,
  p_longitude double precision,
  p_mode text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  cleaned_place text := left(btrim(coalesce(p_place_name, '')), 120);
  opted_in boolean;
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  if cleaned_place = '' then
    return false;
  end if;
  if p_mode not in ('work', 'typed', 'untyped') then
    raise exception 'invalid study mode';
  end if;
  if p_latitude < -90 or p_latitude > 90 or p_longitude < -180 or p_longitude > 180 then
    raise exception 'invalid coordinates';
  end if;

  select coalesce(
    (select fs.share_arrivals from public.friend_settings fs where fs.user_id = me),
    true
  ) into opted_in;

  if not opted_in then
    delete from public.active_study_sessions where user_id = me;
    return false;
  end if;

  insert into public.active_study_sessions (
    user_id, day, place_name, latitude, longitude, mode, started_at, heartbeat_at
  )
  values (
    me, p_day, cleaned_place, p_latitude, p_longitude, p_mode, now(), now()
  )
  on conflict (user_id) do update
    set day = excluded.day,
        place_name = excluded.place_name,
        latitude = excluded.latitude,
        longitude = excluded.longitude,
        mode = excluded.mode,
        started_at = case
          when public.haversine_meters(
            public.active_study_sessions.latitude,
            public.active_study_sessions.longitude,
            excluded.latitude,
            excluded.longitude
          ) <= 100.0 and public.active_study_sessions.day = excluded.day
          then public.active_study_sessions.started_at
          else now()
        end,
        heartbeat_at = now();

  return true;
end;
$$;

revoke execute on function public.upsert_study_session(date, text, double precision, double precision, text) from public, anon;
grant execute on function public.upsert_study_session(date, text, double precision, double precision, text) to authenticated;

create or replace function public.end_study_session()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not signed in';
  end if;

  delete from public.active_study_sessions where user_id = me;
end;
$$;

revoke execute on function public.end_study_session() from public, anon;
grant execute on function public.end_study_session() to authenticated;

create or replace function public.list_nearby_coop_sessions(
  p_latitude double precision,
  p_longitude double precision,
  p_day date
)
returns table (
  user_id uuid,
  username text,
  display_name text,
  look jsonb,
  place_name text,
  is_studying boolean,
  study_mode text,
  started_at timestamptz,
  distance_meters double precision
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
  ),
  candidates as (
    -- Live active study sessions within 100 m (heartbeat within last 15 min)
    select
      s.user_id,
      s.place_name,
      true as is_studying,
      s.mode as study_mode,
      s.started_at,
      public.haversine_meters(p_latitude, p_longitude, s.latitude, s.longitude) as dist_m,
      0 as priority
    from public.active_study_sessions s
    join my_friends mf on mf.friend_id = s.user_id
    left join public.friend_settings fs on fs.user_id = s.user_id
    where s.day = p_day
      and s.heartbeat_at > now() - interval '15 minutes'
      and coalesce(fs.share_arrivals, true) = true
      and not public.blocked_between(auth.uid(), s.user_id)
      and public.haversine_meters(p_latitude, p_longitude, s.latitude, s.longitude) <= 100.0

    union all

    -- Friends who checked in (arrival pin) within 100 m in the last 2 hours
    select
      ap.user_id,
      ap.place_name,
      false as is_studying,
      null::text as study_mode,
      ap.arrived_at as started_at,
      public.haversine_meters(p_latitude, p_longitude, ap.latitude, ap.longitude) as dist_m,
      1 as priority
    from public.arrival_pins ap
    join my_friends mf on mf.friend_id = ap.user_id
    left join public.friend_settings fs on fs.user_id = ap.user_id
    where ap.day = p_day
      and ap.arrived_at > now() - interval '2 hours'
      and coalesce(fs.share_arrivals, true) = true
      and not public.blocked_between(auth.uid(), ap.user_id)
      and public.haversine_meters(p_latitude, p_longitude, ap.latitude, ap.longitude) <= 100.0
  ),
  deduped as (
    select distinct on (c.user_id)
      c.user_id,
      c.place_name,
      c.is_studying,
      c.study_mode,
      c.started_at,
      c.dist_m,
      c.priority
    from candidates c
    order by c.user_id, c.priority asc, c.started_at desc
  )
  select
    d.user_id,
    p.username,
    coalesce(nullif(btrim(p.display_name), ''), p.username) as display_name,
    p.look,
    d.place_name,
    d.is_studying,
    d.study_mode,
    d.started_at,
    d.dist_m as distance_meters
  from deduped d
  join public.profiles p on p.id = d.user_id
  where auth.uid() is not null
  order by d.is_studying desc, d.dist_m asc;
$$;

revoke execute on function public.list_nearby_coop_sessions(double precision, double precision, date) from public, anon;
grant execute on function public.list_nearby_coop_sessions(double precision, double precision, date) to authenticated;
