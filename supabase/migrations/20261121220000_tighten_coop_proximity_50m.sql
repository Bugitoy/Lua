-- Tighten co-op proximity radius from 100 m to 50 m (matching Lua's goal
-- leave radius) across co-op bonus matching, active study sessions, and invite dedupe.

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

  select ci.id into existing_id
  from public.coop_invites ci
  where ci.sender_id = me
    and ci.recipient_id = p_recipient
    and ci.day = p_day
    and ci.status in ('pending', 'accepted')
    and lower(ci.title) = lower(cleaned_title)
    and public.haversine_meters(ci.latitude, ci.longitude, p_latitude, p_longitude) <= 50.0
  limit 1;

  if existing_id is not null then
    return jsonb_build_object('status', 'already_invited', 'invite_id', existing_id);
  end if;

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

  if coalesce(
    (select fs.share_arrivals from public.friend_settings fs where fs.user_id = me),
    true
  ) = false then
    return;
  end if;

  -- Match accepted, non-blocked friends who arrived within 50 m on the same day.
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
      and public.haversine_meters(my_pin.latitude, my_pin.longitude, fp.latitude, fp.longitude) <= 50.0
    order by fp.user_id, abs(extract(epoch from (my_pin.arrived_at - fp.arrived_at))) asc
  loop
    select count(distinct cb.friend_id) into my_pairs_today
    from public.coop_bonuses cb
    where cb.recipient_id = me
      and cb.day = my_pin.day
      and cb.friend_id <> rec.other_id;

    select count(distinct cb.friend_id) into friend_pairs_today
    from public.coop_bonuses cb
    where cb.recipient_id = rec.other_id
      and cb.day = my_pin.day
      and cb.friend_id <> me;

    -- 1) Co-op goal bonus (+50 XP): same place within 50 m on the same day.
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

    -- 2) Walk-together bonus (+35 XP): both arrived within 5 minutes (300 s).
    if rec.diff_seconds <= 300.0 then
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
          ) <= 50.0 and public.active_study_sessions.day = excluded.day
          then public.active_study_sessions.started_at
          else now()
        end,
        heartbeat_at = now();

  return true;
end;
$$;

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
    -- Live active study sessions within 50 m (heartbeat within last 15 min)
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
      and public.haversine_meters(p_latitude, p_longitude, s.latitude, s.longitude) <= 50.0

    union all

    -- Friends who checked in (arrival pin) within 50 m in the last 2 hours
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
      and public.haversine_meters(p_latitude, p_longitude, ap.latitude, ap.longitude) <= 50.0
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
