-- Friends leaderboard: aggregates each accepted friend's synced daily_stats
-- over a local date range [since_day, through_day]. Friends with no rows in
-- that range still appear with zeros so the whole friend list is ranked.

create function public.friends_leaderboard(since_day date, through_day date)
returns table (
  id uuid,
  username text,
  display_name text,
  look jsonb,
  streak integer,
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
