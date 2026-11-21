-- Shared streak milestone rewards: both friends earn +50 XP at 3 days and
-- +150 XP every 7 days indefinitely (7, 14, 21, 28, 35, ...). Tracked per user
-- against best_streak so each friend claims independently and milestones can't
-- be farmed by resetting.

alter table public.shared_streaks
  add column if not exists user_a_claimed_milestone integer not null default 0,
  add column if not exists user_b_claimed_milestone integer not null default 0;

-- Returns the highest reached milestone above `claimed_through` and the total
-- unclaimed XP across all reached milestones (3d=50, then +150 every 7 days).
create function public.shared_streak_unclaimed(best integer, claimed_through integer)
returns table (milestone integer, xp integer)
language sql
immutable
set search_path = ''
as $$
  with milestones as (
    select 3 as days, 50 as reward
    where best >= 3 and claimed_through < 3
    union all
    select w * 7 as days, 150 as reward
    from generate_series(
      greatest(1, floor(claimed_through / 7.0)::integer + 1),
      floor(best / 7.0)::integer
    ) as w
    where best >= 7
  )
  select
    coalesce(max(m.days), 0)::integer as milestone,
    coalesce(sum(m.reward), 0)::integer as xp
  from milestones m;
$$;

revoke execute on function public.shared_streak_unclaimed(integer, integer) from public, anon, authenticated;

drop function if exists public.list_shared_streaks(date);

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
  freeze_available boolean,
  recent_days text[],
  claimable_milestone integer,
  claimable_xp integer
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
  days_arr text[];
  this_week date := date_trunc('week', today::timestamp)::date;
begin
  if me is null then
    raise exception 'not signed in';
  end if;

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
    days_arr := coalesce(rec.recent_days, '{}');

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
          days_arr := array_append(days_arr, 'done');
        elsif a_total > 0 or b_total > 0 then
          if cur_streak > 0 then
            wk := date_trunc('week', d::timestamp)::date;
            if frz_week is distinct from wk then
              frz_week := wk;
              days_arr := array_append(days_arr, 'frozen');
            else
              cur_streak := 0;
              days_arr := array_append(days_arr, 'missed');
            end if;
          else
            days_arr := array_append(days_arr, 'missed');
          end if;
        end if;

        if array_length(days_arr, 1) > 6 then
          days_arr := days_arr[array_length(days_arr, 1) - 5 : array_length(days_arr, 1)];
        end if;

        d := d + 1;
      end loop;

      update public.shared_streaks
      set current_streak = cur_streak,
          best_streak = max_streak,
          last_counted_day = today - 1,
          freeze_week_start = frz_week,
          recent_days = days_arr
      where user_a = rec.user_a and user_b = rec.user_b;
    end if;
  end loop;

  return query
    with today_me as (
      select (ds.goals_total > 0 and ds.goals_done >= ds.goals_total) as done
      from public.daily_stats ds
      where ds.user_id = me and ds.day = today
    ),
    rows as (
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
        coalesce((select done from today_me), false) as my_done_today,
        coalesce((
          select (ds.goals_total > 0 and ds.goals_done >= ds.goals_total)
          from public.daily_stats ds
          where ds.user_id = p.id and ds.day = today
        ), false) as friend_done_today,
        s.current_streak as base_streak,
        s.best_streak as base_best,
        (s.freeze_week_start is distinct from this_week) as freeze_available,
        coalesce(s.recent_days, '{}') as recent_days,
        case when s.user_a = me then s.user_a_claimed_milestone else s.user_b_claimed_milestone end as claimed_through,
        coalesce(s.accepted_at, s.created_at) as sort_ts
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
    ),
    live as (
      select
        r.*,
        (r.base_streak + case when r.status = 'active' and r.my_done_today and r.friend_done_today then 1 else 0 end)::integer as live_streak,
        greatest(
          r.base_best,
          r.base_streak + case when r.status = 'active' and r.my_done_today and r.friend_done_today then 1 else 0 end
        )::integer as live_best
      from rows r
    )
    select
      l.friend_id,
      l.friend_username,
      l.friend_display_name,
      l.friend_look,
      l.friend_streak,
      l.friend_xp,
      l.friend_health_ratio,
      l.friend_challenge_wins,
      l.status,
      l.is_requester,
      l.live_streak as current_streak,
      l.live_best as best_streak,
      l.my_done_today,
      l.friend_done_today,
      l.freeze_available,
      l.recent_days,
      u.milestone as claimable_milestone,
      u.xp as claimable_xp
    from live l
    cross join lateral public.shared_streak_unclaimed(
      case when l.status = 'active' then l.live_best else 0 end,
      l.claimed_through
    ) u
    order by
      case l.status when 'active' then 0 else 1 end,
      l.live_streak desc,
      l.sort_ts desc;
end;
$$;

-- Atomically claims all reached shared-streak milestone rewards for the caller.
create function public.claim_shared_streak_reward(friend uuid, today date)
returns table (milestone integer, xp integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  a uuid := least(me, friend);
  b uuid := greatest(me, friend);
  rec public.shared_streaks;
  both_today boolean;
  live_best integer;
  claimed_through integer;
  out_milestone integer;
  out_xp integer;
begin
  if me is null then
    raise exception 'not signed in';
  end if;

  select * into rec
  from public.shared_streaks s
  where s.user_a = a and s.user_b = b and s.status = 'active'
  for update;

  if not found then
    return query select 0, 0;
    return;
  end if;

  both_today :=
    exists (
      select 1 from public.daily_stats ds
      where ds.user_id = a and ds.day = today and ds.goals_total > 0 and ds.goals_done >= ds.goals_total
    )
    and exists (
      select 1 from public.daily_stats ds
      where ds.user_id = b and ds.day = today and ds.goals_total > 0 and ds.goals_done >= ds.goals_total
    );

  live_best := greatest(rec.best_streak, rec.current_streak + case when both_today then 1 else 0 end);
  claimed_through := case when rec.user_a = me then rec.user_a_claimed_milestone else rec.user_b_claimed_milestone end;

  select u.milestone, u.xp into out_milestone, out_xp
  from public.shared_streak_unclaimed(live_best, claimed_through) u;

  if out_xp > 0 then
    if rec.user_a = me then
      update public.shared_streaks
      set user_a_claimed_milestone = out_milestone,
          best_streak = greatest(best_streak, live_best)
      where user_a = a and user_b = b;
    else
      update public.shared_streaks
      set user_b_claimed_milestone = out_milestone,
          best_streak = greatest(best_streak, live_best)
      where user_a = a and user_b = b;
    end if;
  end if;

  return query select coalesce(out_milestone, 0), coalesce(out_xp, 0);
end;
$$;

revoke execute on function public.list_shared_streaks(date) from public, anon;
revoke execute on function public.claim_shared_streak_reward(uuid, date) from public, anon;
grant execute on function public.list_shared_streaks(date) to authenticated;
grant execute on function public.claim_shared_streak_reward(uuid, date) to authenticated;
