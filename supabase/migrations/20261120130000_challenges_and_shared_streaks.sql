-- Stage 2: 1-on-1 Weekly Challenges (distance or work/study hours) with
-- winner trophies & participation XP, plus opt-in Shared Streaks with a
-- 1-free-freeze-per-week safeguard.

-- 1. Weekly Challenges -------------------------------------------------------

create table public.challenges (
  id uuid primary key default gen_random_uuid(),
  challenger_id uuid not null references public.profiles (id) on delete cascade,
  opponent_id uuid not null references public.profiles (id) on delete cascade,
  metric text not null,
  status text not null default 'pending',
  start_day date not null,
  end_day date not null,
  winner_id uuid references public.profiles (id) on delete set null,
  challenger_score double precision,
  opponent_score double precision,
  challenger_claimed boolean not null default false,
  opponent_claimed boolean not null default false,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  completed_at timestamptz,
  constraint challenges_not_self check (challenger_id <> opponent_id),
  constraint challenges_metric check (metric in ('distance', 'study')),
  constraint challenges_status check (status in ('pending', 'active', 'completed', 'declined')),
  constraint challenges_dates check (end_day >= start_day)
);

-- At most one pending or active duel per pair of friends at a time.
create unique index challenges_active_pair_idx
  on public.challenges (least(challenger_id, opponent_id), greatest(challenger_id, opponent_id))
  where status in ('pending', 'active');

create index challenges_challenger_idx on public.challenges (challenger_id, status);
create index challenges_opponent_idx on public.challenges (opponent_id, status);

alter table public.challenges enable row level security;
revoke all on public.challenges from anon, authenticated;

-- Creates a pending 7-day duel invite. Returns:
--   { "status": "created", "id": "<uuid>" }
--   { "status": "already_exists" | "not_friends" | "invalid_metric" }
create function public.create_challenge(opponent uuid, p_metric text, today date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  new_id uuid;
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  if p_metric not in ('distance', 'study') then
    return jsonb_build_object('status', 'invalid_metric');
  end if;
  if opponent is null or opponent = me or public.blocked_between(me, opponent) then
    return jsonb_build_object('status', 'not_friends');
  end if;
  if not exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester = me and f.addressee = opponent)
        or (f.addressee = me and f.requester = opponent))
  ) then
    return jsonb_build_object('status', 'not_friends');
  end if;

  if exists (
    select 1 from public.challenges c
    where c.status in ('pending', 'active')
      and ((c.challenger_id = me and c.opponent_id = opponent)
        or (c.challenger_id = opponent and c.opponent_id = me))
  ) then
    return jsonb_build_object('status', 'already_exists');
  end if;

  insert into public.challenges (challenger_id, opponent_id, metric, status, start_day, end_day)
  values (me, opponent, p_metric, 'pending', today, today + 6)
  returning id into new_id;

  return jsonb_build_object('status', 'created', 'id', new_id);
exception
  when unique_violation then
    return jsonb_build_object('status', 'already_exists');
end;
$$;

-- Accepts or declines an incoming challenge invite. Accepting starts a fresh
-- 7-day window from `today`.
create function public.respond_challenge(p_challenge_id uuid, accept boolean, today date)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  row_rec public.challenges;
begin
  if me is null then
    raise exception 'not signed in';
  end if;

  select * into row_rec from public.challenges where id = p_challenge_id;
  if not found or row_rec.opponent_id <> me or row_rec.status <> 'pending' then
    return 'not_found';
  end if;

  if accept then
    if public.blocked_between(me, row_rec.challenger_id) then
      delete from public.challenges where id = p_challenge_id;
      return 'not_found';
    end if;
    update public.challenges
    set status = 'active',
        accepted_at = now(),
        start_day = today,
        end_day = today + 6
    where id = p_challenge_id;
    return 'accepted';
  else
    update public.challenges
    set status = 'declined'
    where id = p_challenge_id;
    return 'declined';
  end if;
end;
$$;

-- Lets the challenger cancel a pending outgoing invite.
create function public.cancel_challenge(p_challenge_id uuid)
returns boolean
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
  delete from public.challenges
  where id = p_challenge_id
    and challenger_id = me
    and status = 'pending';
  return found;
end;
$$;

-- Lists the caller's pending, active, and recent/unclaimed completed duels.
-- Automatically finalizes any active duel whose end_day < today and awards
-- the winner's challenge_wins trophy count on profiles.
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

-- Claims reward XP for a completed challenge (100 win, 60 tie, 40 participation).
create function public.claim_challenge_reward(p_challenge_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  rec public.challenges;
  xp_award integer;
begin
  if me is null then
    raise exception 'not signed in';
  end if;

  select * into rec from public.challenges where id = p_challenge_id for update;
  if not found or rec.status <> 'completed' or me not in (rec.challenger_id, rec.opponent_id) then
    return 0;
  end if;

  if rec.challenger_id = me then
    if rec.challenger_claimed then return 0; end if;
    update public.challenges set challenger_claimed = true where id = p_challenge_id;
  else
    if rec.opponent_claimed then return 0; end if;
    update public.challenges set opponent_claimed = true where id = p_challenge_id;
  end if;

  if rec.winner_id = me then
    xp_award := 100;
  elsif rec.winner_id is null then
    xp_award := 60;
  else
    xp_award := 40;
  end if;
  return xp_award;
end;
$$;

-- 2. Shared Streaks (opt-in per friend, 1 free weekly freeze) ----------------

create table public.shared_streaks (
  user_a uuid not null references public.profiles (id) on delete cascade,
  user_b uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending',
  requested_by uuid not null references public.profiles (id) on delete cascade,
  current_streak integer not null default 0,
  best_streak integer not null default 0,
  last_counted_day date,
  freeze_week_start date,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  primary key (user_a, user_b),
  constraint shared_streaks_order check (user_a < user_b),
  constraint shared_streaks_status check (status in ('pending', 'active')),
  constraint shared_streaks_counts check (current_streak >= 0 and best_streak >= 0)
);

create index shared_streaks_user_b_idx on public.shared_streaks (user_b);

alter table public.shared_streaks enable row level security;
revoke all on public.shared_streaks from anon, authenticated;

-- Requests a shared streak with an accepted friend. If the friend had already
-- requested one, accepts it immediately.
create function public.request_shared_streak(friend uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  a uuid;
  b uuid;
  existing public.shared_streaks;
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  if friend is null or friend = me or public.blocked_between(me, friend) then
    return 'not_friends';
  end if;
  if not exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester = me and f.addressee = friend)
        or (f.addressee = me and f.requester = friend))
  ) then
    return 'not_friends';
  end if;

  a := least(me, friend);
  b := greatest(me, friend);
  select * into existing from public.shared_streaks where user_a = a and user_b = b;

  if found then
    if existing.status = 'active' then
      return 'already_active';
    end if;
    if existing.requested_by = me then
      return 'already_requested';
    end if;
    update public.shared_streaks
    set status = 'active', accepted_at = now()
    where user_a = a and user_b = b;
    return 'accepted';
  end if;

  insert into public.shared_streaks (user_a, user_b, status, requested_by)
  values (a, b, 'pending', me);
  return 'requested';
end;
$$;

create function public.respond_shared_streak(friend uuid, accept boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  a uuid := least(me, friend);
  b uuid := greatest(me, friend);
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  if accept then
    update public.shared_streaks
    set status = 'active', accepted_at = now()
    where user_a = a and user_b = b and status = 'pending' and requested_by <> me;
  else
    delete from public.shared_streaks
    where user_a = a and user_b = b and status = 'pending' and requested_by <> me;
  end if;
  return found;
end;
$$;

create function public.remove_shared_streak(friend uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  a uuid := least(me, friend);
  b uuid := greatest(me, friend);
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  delete from public.shared_streaks where user_a = a and user_b = b;
  return found;
end;
$$;

-- Syncs finished days (up to today - 1) for every active shared streak the
-- caller participates in, applying at most 1 free freeze per Monday–Sunday
-- week, and returns live today completion flags for both friends.
create function public.list_shared_streaks(today date)
returns table (
  friend_id uuid,
  friend_username text,
  friend_display_name text,
  friend_look jsonb,
  friend_streak integer,
  friend_xp integer,
  friend_health_ratio double precision,
  friend_challenge_wins integer,
  status text,
  is_requester boolean,
  current_streak integer,
  best_streak integer,
  my_done_today boolean,
  friend_done_today boolean,
  freeze_available boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  rec record;
  start_d date;
  d date;
  a_done integer;
  a_total integer;
  b_done integer;
  b_total integer;
  a_ok boolean;
  b_ok boolean;
  cur_streak integer;
  max_streak integer;
  frz_week date;
  wk date;
  this_week date := date_trunc('week', today::timestamp)::date;
begin
  if me is null then
    raise exception 'not signed in';
  end if;

  -- Advance active shared streaks through yesterday (today - 1).
  for rec in
    select *
    from public.shared_streaks s
    where s.status = 'active'
      and me in (s.user_a, s.user_b)
    for update
  loop
    cur_streak := rec.current_streak;
    max_streak := rec.best_streak;
    frz_week := rec.freeze_week_start;

    start_d := greatest(
      coalesce(rec.last_counted_day + 1, coalesce(rec.accepted_at, rec.created_at)::date),
      today - 14
    );

    if start_d <= today - 1 then
      d := start_d;
      while d <= today - 1 loop
        select coalesce(ds.goals_done, 0), coalesce(ds.goals_total, 0)
          into a_done, a_total
        from public.daily_stats ds
        where ds.user_id = rec.user_a and ds.day = d;
        if not found then a_done := 0; a_total := 0; end if;

        select coalesce(ds.goals_done, 0), coalesce(ds.goals_total, 0)
          into b_done, b_total
        from public.daily_stats ds
        where ds.user_id = rec.user_b and ds.day = d;
        if not found then b_done := 0; b_total := 0; end if;

        a_ok := a_total > 0 and a_done >= a_total;
        b_ok := b_total > 0 and b_done >= b_total;

        if a_ok and b_ok then
          cur_streak := cur_streak + 1;
          if cur_streak > max_streak then max_streak := cur_streak; end if;
        elsif (a_total > 0 or b_total > 0) and cur_streak > 0 then
          wk := date_trunc('week', d::timestamp)::date;
          if frz_week is distinct from wk then
            frz_week := wk;
          else
            cur_streak := 0;
          end if;
        end if;

        d := d + 1;
      end loop;

      update public.shared_streaks
      set current_streak = cur_streak,
          best_streak = max_streak,
          last_counted_day = today - 1,
          freeze_week_start = frz_week
      where user_a = rec.user_a and user_b = rec.user_b;
    end if;
  end loop;

  return query
    with today_me as (
      select (ds.goals_total > 0 and ds.goals_done >= ds.goals_total) as done
      from public.daily_stats ds
      where ds.user_id = me and ds.day = today
    )
    select
      p.id as friend_id,
      p.username as friend_username,
      p.display_name as friend_display_name,
      p.look as friend_look,
      p.streak as friend_streak,
      p.xp as friend_xp,
      p.health_ratio as friend_health_ratio,
      p.challenge_wins as friend_challenge_wins,
      s.status,
      (s.requested_by = me) as is_requester,
      (
        s.current_streak
        + case
            when s.status = 'active'
              and coalesce((select done from today_me), false)
              and coalesce((
                select (ds.goals_total > 0 and ds.goals_done >= ds.goals_total)
                from public.daily_stats ds
                where ds.user_id = p.id and ds.day = today
              ), false)
            then 1 else 0
          end
      )::integer as current_streak,
      greatest(
        s.best_streak,
        s.current_streak
        + case
            when s.status = 'active'
              and coalesce((select done from today_me), false)
              and coalesce((
                select (ds.goals_total > 0 and ds.goals_done >= ds.goals_total)
                from public.daily_stats ds
                where ds.user_id = p.id and ds.day = today
              ), false)
            then 1 else 0
          end
      )::integer as best_streak,
      coalesce((select done from today_me), false) as my_done_today,
      coalesce((
        select (ds.goals_total > 0 and ds.goals_done >= ds.goals_total)
        from public.daily_stats ds
        where ds.user_id = p.id and ds.day = today
      ), false) as friend_done_today,
      (s.freeze_week_start is distinct from this_week) as freeze_available
    from public.shared_streaks s
    join public.profiles p
      on p.id = case when s.user_a = me then s.user_b else s.user_a end
    where me in (s.user_a, s.user_b)
      and not public.blocked_between(me, p.id)
      and exists (
        select 1 from public.friendships f
        where f.status = 'accepted'
          and ((f.requester = me and f.addressee = p.id)
            or (f.addressee = me and f.requester = p.id))
      )
    order by
      case s.status when 'active' then 0 else 1 end,
      s.current_streak desc,
      coalesce(s.accepted_at, s.created_at) desc;
end;
$$;

revoke execute on function public.create_challenge(uuid, text, date) from public, anon;
revoke execute on function public.respond_challenge(uuid, boolean, date) from public, anon;
revoke execute on function public.cancel_challenge(uuid) from public, anon;
revoke execute on function public.list_challenges(date) from public, anon;
revoke execute on function public.claim_challenge_reward(uuid) from public, anon;
revoke execute on function public.request_shared_streak(uuid) from public, anon;
revoke execute on function public.respond_shared_streak(uuid, boolean) from public, anon;
revoke execute on function public.remove_shared_streak(uuid) from public, anon;
revoke execute on function public.list_shared_streaks(date) from public, anon;

grant execute on function public.create_challenge(uuid, text, date) to authenticated;
grant execute on function public.respond_challenge(uuid, boolean, date) to authenticated;
grant execute on function public.cancel_challenge(uuid) to authenticated;
grant execute on function public.list_challenges(date) to authenticated;
grant execute on function public.claim_challenge_reward(uuid) to authenticated;
grant execute on function public.request_shared_streak(uuid) to authenticated;
grant execute on function public.respond_shared_streak(uuid, boolean) to authenticated;
grant execute on function public.remove_shared_streak(uuid) to authenticated;
grant execute on function public.list_shared_streaks(date) to authenticated;
