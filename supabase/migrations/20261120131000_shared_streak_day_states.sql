-- Tracks the recent day outcomes ('done' | 'missed' | 'frozen') on each
-- shared streak so the 7-square progress bar starts on square 1 and colours
-- completed (green), missed (red), and frozen (blue) days accurately.

alter table public.shared_streaks
  add column if not exists recent_days text[] not null default '{}';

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
  recent_days text[]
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

        -- Keep only the most recent 6 finished days so slot 7 is always today.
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
      (s.freeze_week_start is distinct from this_week) as freeze_available,
      coalesce(s.recent_days, '{}') as recent_days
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

revoke execute on function public.list_shared_streaks(date) from public, anon;
grant execute on function public.list_shared_streaks(date) to authenticated;
