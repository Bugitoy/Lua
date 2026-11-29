-- Phase 5 Part 4: Shared Streak Freezes (Pair Protection)
--
-- Rules:
-- - Free pairs (neither friend has active Luarly+) get 0 freezes/week.
-- - Any pair where at least one friend has active Luarly+ (`public.user_has_lua_plus`)
--   gets 1 freeze per Shared Streak per Monday–Sunday week.
-- - When a Luarly+ member's freeze saves a streak with a Free friend, we record
--   `last_freeze_day` and `last_freeze_sponsor` so:
--     1. The Luarly+ friend's client can trigger a deduped `shared_streak_freeze` push
--        notification to the Free friend: "Saved by [Name]'s Luarly+ freeze!".
--     2. The Free friend sees an in-app notice once (marked seen via
--        `acknowledge_shared_streak_freeze`) and a subtle card indicator.

-- 1. Allow 'shared_streak_freeze' in push_log ---------------------------------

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
      'shared_streak_freeze',
      'pin_reaction',
      'coop_invite',
      'coop_bonus'
    )
  );

-- 2. Track freeze sponsor & per-user seen day on shared_streaks ---------------

alter table public.shared_streaks
  add column if not exists last_freeze_day date,
  add column if not exists last_freeze_sponsor uuid references public.profiles (id) on delete set null,
  add column if not exists user_a_freeze_seen_day date,
  add column if not exists user_b_freeze_seen_day date;

-- 3. Update list_shared_streaks(today) with Luarly+ pair freeze evaluation ----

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
  claimable_xp integer,
  pair_has_plus boolean,
  friend_is_plus boolean,
  last_freeze_day date,
  freeze_saved_by_friend boolean,
  unseen_freeze_notice boolean,
  should_push_freeze_to_friend boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  me_plus boolean;
  rec record;
  start_d date;
  d date;
  a_done integer;
  a_total integer;
  b_done integer;
  b_total integer;
  a_ok boolean;
  b_ok boolean;
  a_plus boolean;
  b_plus boolean;
  has_pair_plus boolean;
  cur_streak integer;
  max_streak integer;
  frz_week date;
  last_frz_day date;
  last_frz_sponsor uuid;
  wk date;
  days_arr text[];
  this_week date := date_trunc('week', today::timestamp)::date;
begin
  if me is null then
    raise exception 'not signed in';
  end if;

  me_plus := public.user_has_lua_plus(me);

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
    last_frz_day := rec.last_freeze_day;
    last_frz_sponsor := rec.last_freeze_sponsor;
    days_arr := coalesce(rec.recent_days, '{}');

    a_plus := public.user_has_lua_plus(rec.user_a);
    b_plus := public.user_has_lua_plus(rec.user_b);
    has_pair_plus := a_plus or b_plus;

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
            if has_pair_plus and frz_week is distinct from wk then
              frz_week := wk;
              last_frz_day := d;
              last_frz_sponsor := case
                when a_plus and not b_plus then rec.user_a
                when b_plus and not a_plus then rec.user_b
                else null
              end;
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
          last_freeze_day = last_frz_day,
          last_freeze_sponsor = last_frz_sponsor,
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
        public.user_has_lua_plus(p.id) as f_plus,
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
        s.freeze_week_start,
        s.last_freeze_day,
        s.last_freeze_sponsor,
        case when s.user_a = me then s.user_a_freeze_seen_day else s.user_b_freeze_seen_day end as my_freeze_seen_day,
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
        (me_plus or r.f_plus) as pair_plus,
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
      (l.pair_plus and l.freeze_week_start is distinct from this_week) as freeze_available,
      l.recent_days,
      u.milestone as claimable_milestone,
      u.xp as claimable_xp,
      l.pair_plus as pair_has_plus,
      l.f_plus as friend_is_plus,
      l.last_freeze_day,
      (
        l.last_freeze_day is not null
        and l.last_freeze_sponsor = l.friend_id
        and l.last_freeze_day >= today - 7
      ) as freeze_saved_by_friend,
      (
        l.status = 'active'
        and not me_plus
        and l.last_freeze_day is not null
        and l.last_freeze_sponsor = l.friend_id
        and l.last_freeze_day >= today - 7
        and l.my_freeze_seen_day is distinct from l.last_freeze_day
      ) as unseen_freeze_notice,
      (
        l.status = 'active'
        and me_plus
        and not l.f_plus
        and l.last_freeze_day is not null
        and l.last_freeze_sponsor = me
        and l.last_freeze_day >= today - 2
      ) as should_push_freeze_to_friend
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

-- 4. Mark a freeze notice as seen by the caller -------------------------------

create or replace function public.acknowledge_shared_streak_freeze(friend uuid, freeze_day date)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  a uuid;
  b uuid;
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  if friend is null or friend = me or freeze_day is null then
    return false;
  end if;

  a := least(me, friend);
  b := greatest(me, friend);

  if me = a then
    update public.shared_streaks
    set user_a_freeze_seen_day = freeze_day
    where user_a = a and user_b = b;
  else
    update public.shared_streaks
    set user_b_freeze_seen_day = freeze_day
    where user_a = a and user_b = b;
  end if;

  return found;
end;
$$;

revoke execute on function public.list_shared_streaks(date) from public, anon;
revoke execute on function public.acknowledge_shared_streak_freeze(uuid, date) from public, anon;
grant execute on function public.list_shared_streaks(date) to authenticated;
grant execute on function public.acknowledge_shared_streak_freeze(uuid, date) to authenticated;
