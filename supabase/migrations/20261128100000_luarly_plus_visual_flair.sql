-- Phase 5 · Part 7: Luarly+ Visual Flair
-- Expose the trigger-synced read-only `profiles.is_plus` flag across all
-- friend, leaderboard, challenge, and co-op RPCs so subscribers render with
-- glowing usernames everywhere friends see them.

-- 1. list_friends -------------------------------------------------------------

drop function if exists public.list_friends();

create function public.list_friends()
returns table (
  id uuid,
  username text,
  display_name text,
  look jsonb,
  xp integer,
  streak integer,
  health_ratio double precision,
  challenge_wins integer,
  is_plus boolean,
  relation text,
  since timestamptz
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
    coalesce(p.is_plus, false) as is_plus,
    case
      when f.status = 'accepted' then 'friend'
      when f.addressee = auth.uid() then 'incoming'
      else 'outgoing'
    end,
    coalesce(f.accepted_at, f.created_at)
  from public.friendships f
  join public.profiles p
    on p.id = case when f.requester = auth.uid() then f.addressee else f.requester end
  where auth.uid() in (f.requester, f.addressee)
  order by coalesce(f.accepted_at, f.created_at) desc;
$$;

revoke execute on function public.list_friends() from public, anon;
grant execute on function public.list_friends() to authenticated;

-- 2. find_by_friend_code ------------------------------------------------------

drop function if exists public.find_by_friend_code(text);

create function public.find_by_friend_code(code text)
returns table (
  id uuid,
  username text,
  display_name text,
  look jsonb,
  xp integer,
  streak integer,
  is_plus boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.username, p.display_name, p.look, p.xp, p.streak, coalesce(p.is_plus, false) as is_plus
  from public.friend_codes f
  join public.profiles p on p.id = f.user_id
  where f.code = public.normalize_friend_code(find_by_friend_code.code)
    and auth.uid() is not null
    and not public.blocked_between(auth.uid(), p.id);
$$;

revoke execute on function public.find_by_friend_code(text) from public, anon;
grant execute on function public.find_by_friend_code(text) to authenticated;

-- 3. search_profiles ----------------------------------------------------------

drop function if exists public.search_profiles(text);

create function public.search_profiles(term text)
returns table (
  id uuid,
  username text,
  display_name text,
  look jsonb,
  xp integer,
  streak integer,
  is_plus boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  cleaned text := btrim(coalesce(term, ''));
  pattern text;
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  cleaned := regexp_replace(cleaned, '^@', '');
  if length(cleaned) < 2 then
    return;
  end if;
  pattern := replace(replace(replace(lower(cleaned), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    select p.id, p.username, p.display_name, p.look, p.xp, p.streak, coalesce(p.is_plus, false) as is_plus
    from public.profiles p
    where lower(p.username) like pattern
      and p.id <> me
      and not public.blocked_between(me, p.id)
      and (
        public.can_request_from_search(me, p.id)
        or exists (
          select 1 from public.friendships f
          where (f.requester = me and f.addressee = p.id) or (f.addressee = me and f.requester = p.id)
        )
      )
    order by lower(p.username)
    limit 20;
end;
$$;

revoke execute on function public.search_profiles(text) from public, anon;
grant execute on function public.search_profiles(text) to authenticated;

-- 4. friends_leaderboard ------------------------------------------------------

drop function if exists public.friends_leaderboard(date, date);

create function public.friends_leaderboard(since_day date, through_day date)
returns table (
  id uuid,
  username text,
  display_name text,
  look jsonb,
  streak integer,
  is_plus boolean,
  goals_done integer,
  goals_total integer,
  meters double precision,
  work_hours double precision
)
language sql
stable
security definer
set search_path = ''
as $$
  with my_friends as (
    select case when f.requester = auth.uid() then f.addressee else f.requester end as friend_id
    from public.friendships f
    where f.status = 'accepted'
      and auth.uid() in (f.requester, f.addressee)
  ),
  totals as (
    select
      d.user_id,
      coalesce(sum(d.goals_done), 0)::integer as goals_done,
      coalesce(sum(d.goals_total), 0)::integer as goals_total,
      coalesce(sum(d.meters), 0)::double precision as meters,
      coalesce(sum(d.work_hours), 0)::double precision as work_hours
    from public.daily_stats d
    join my_friends mf on mf.friend_id = d.user_id
    where d.day between since_day and through_day
    group by d.user_id
  )
  select
    p.id,
    p.username,
    p.display_name,
    p.look,
    p.streak,
    coalesce(p.is_plus, false) as is_plus,
    coalesce(t.goals_done, 0) as goals_done,
    coalesce(t.goals_total, 0) as goals_total,
    coalesce(t.meters, 0) as meters,
    coalesce(t.work_hours, 0) as work_hours
  from my_friends mf
  join public.profiles p on p.id = mf.friend_id
  left join totals t on t.user_id = p.id
  where auth.uid() is not null;
$$;

revoke execute on function public.friends_leaderboard(date, date) from public, anon;
grant execute on function public.friends_leaderboard(date, date) to authenticated;

-- 5. get_friend_card ----------------------------------------------------------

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
  is_plus boolean,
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
    coalesce(p.is_plus, false) as is_plus,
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

-- 6. list_challenges ----------------------------------------------------------

drop function if exists public.list_challenges(date);

create function public.list_challenges(today date)
returns table (
  id uuid,
  metric text,
  status text,
  start_day date,
  end_day date,
  created_at timestamptz,
  accepted_at timestamptz,
  completed_at timestamptz,
  is_challenger boolean,
  opponent_id uuid,
  opponent_username text,
  opponent_display_name text,
  opponent_look jsonb,
  opponent_streak integer,
  opponent_xp integer,
  opponent_health_ratio double precision,
  opponent_challenge_wins integer,
  opponent_is_plus boolean,
  my_score double precision,
  opponent_score double precision,
  winner_id uuid,
  claimed boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  rec record;
  c_score double precision;
  o_score double precision;
  win_id uuid;
begin
  if me is null then
    raise exception 'not signed in';
  end if;

  -- Expire unanswered invites older than 7 days.
  update public.challenges c
  set status = 'declined'
  where c.status = 'pending'
    and me in (c.challenger_id, c.opponent_id)
    and c.created_at < now() - interval '7 days';

  -- Finalize any active duels whose 7-day window has ended.
  for rec in
    select *
    from public.challenges c
    where c.status = 'active'
      and me in (c.challenger_id, c.opponent_id)
      and c.end_day < today
    for update
  loop
    select coalesce(sum(case when rec.metric = 'distance' then d.meters else d.work_hours end), 0)
      into c_score
    from public.daily_stats d
    where d.user_id = rec.challenger_id
      and d.day between rec.start_day and rec.end_day;

    select coalesce(sum(case when rec.metric = 'distance' then d.meters else d.work_hours end), 0)
      into o_score
    from public.daily_stats d
    where d.user_id = rec.opponent_id
      and d.day between rec.start_day and rec.end_day;

    if c_score > o_score then
      win_id := rec.challenger_id;
    elsif o_score > c_score then
      win_id := rec.opponent_id;
    else
      win_id := null;
    end if;

    update public.challenges
    set status = 'completed',
        challenger_score = c_score,
        opponent_score = o_score,
        winner_id = win_id,
        completed_at = now()
    where public.challenges.id = rec.id
      and public.challenges.status = 'active';

    if found and win_id is not null then
      update public.profiles
      set challenge_wins = challenge_wins + 1
      where public.profiles.id = win_id;
    end if;
  end loop;

  return query
    select
      c.id,
      c.metric,
      c.status,
      c.start_day,
      c.end_day,
      c.created_at,
      c.accepted_at,
      c.completed_at,
      (c.challenger_id = me) as is_challenger,
      p.id as opponent_id,
      p.username as opponent_username,
      p.display_name as opponent_display_name,
      p.look as opponent_look,
      p.streak as opponent_streak,
      p.xp as opponent_xp,
      p.health_ratio as opponent_health_ratio,
      p.challenge_wins as opponent_challenge_wins,
      coalesce(p.is_plus, false) as opponent_is_plus,
      case
        when c.status = 'completed' then
          coalesce(case when c.challenger_id = me then c.challenger_score else c.opponent_score end, 0)
        when c.status = 'active' then (
          select coalesce(sum(case when c.metric = 'distance' then d.meters else d.work_hours end), 0)
          from public.daily_stats d
          where d.user_id = me and d.day between c.start_day and c.end_day
        )
        else 0
      end as my_score,
      case
        when c.status = 'completed' then
          coalesce(case when c.challenger_id = me then c.opponent_score else c.challenger_score end, 0)
        when c.status = 'active' then (
          select coalesce(sum(case when c.metric = 'distance' then d.meters else d.work_hours end), 0)
          from public.daily_stats d
          where d.user_id = p.id and d.day between c.start_day and c.end_day
        )
        else 0
      end as opponent_score,
      c.winner_id,
      case when c.challenger_id = me then c.challenger_claimed else c.opponent_claimed end as claimed
    from public.challenges c
    join public.profiles p
      on p.id = case when c.challenger_id = me then c.opponent_id else c.challenger_id end
    where me in (c.challenger_id, c.opponent_id)
      and not public.blocked_between(me, p.id)
      and (
        c.status in ('pending', 'active')
        or (
          c.status = 'completed'
          and (
            (case when c.challenger_id = me then not c.challenger_claimed else not c.opponent_claimed end)
            or c.completed_at > now() - interval '14 days'
          )
        )
      )
    order by
      case c.status when 'active' then 0 when 'pending' then 1 else 2 end,
      coalesce(c.completed_at, c.accepted_at, c.created_at) desc;
end;
$$;

revoke execute on function public.list_challenges(date) from public, anon;
grant execute on function public.list_challenges(date) to authenticated;

-- 7. list_coop_invites --------------------------------------------------------

drop function if exists public.list_coop_invites(date);

create function public.list_coop_invites(today date)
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
  friend_challenge_wins integer,
  friend_is_plus boolean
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
    p.challenge_wins as friend_challenge_wins,
    coalesce(p.is_plus, false) as friend_is_plus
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

-- 8. check_coop_bonuses -------------------------------------------------------

drop function if exists public.check_coop_bonuses(uuid);

create function public.check_coop_bonuses(p_pin_id uuid)
returns table (
  bonus_id uuid,
  friend_id uuid,
  friend_username text,
  friend_display_name text,
  friend_look jsonb,
  friend_is_plus boolean,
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

  for rec in
    select distinct on (fp.user_id)
      fp.user_id as other_id,
      fp.id as other_pin_id,
      fp.arrived_at as other_arrived_at,
      fp.place_name as other_place_name,
      p.username,
      coalesce(nullif(btrim(p.display_name), ''), p.username) as display_name,
      p.look,
      coalesce(p.is_plus, false) as is_plus,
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
        friend_is_plus := rec.is_plus;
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
          friend_is_plus := rec.is_plus;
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

-- 9. claim_incoming_coop_bonuses ----------------------------------------------

drop function if exists public.claim_incoming_coop_bonuses();

create function public.claim_incoming_coop_bonuses()
returns table (
  bonus_id uuid,
  friend_id uuid,
  friend_username text,
  friend_display_name text,
  friend_look jsonb,
  friend_is_plus boolean,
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
      coalesce(p.is_plus, false) as friend_is_plus,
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

-- 10. list_nearby_coop_sessions -----------------------------------------------

drop function if exists public.list_nearby_coop_sessions(double precision, double precision, date);

create function public.list_nearby_coop_sessions(
  p_latitude double precision,
  p_longitude double precision,
  p_day date
)
returns table (
  user_id uuid,
  username text,
  display_name text,
  look jsonb,
  is_plus boolean,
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
    coalesce(p.is_plus, false) as is_plus,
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
