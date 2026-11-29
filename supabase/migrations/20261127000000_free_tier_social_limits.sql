-- Phase 5 Part 1: Enforce Free-tier social limits (1 active 1-on-1 Challenge
-- and 1 active Shared Streak at a time) while keeping Luarly+ unlimited.
--
-- Graceful downgrade behavior:
-- - If a Luarly+ user cancels while having >1 active Challenge or Shared Streak,
--   all existing duels and streaks continue scoring, finalizing, and claiming
--   rewards normally; only starting or accepting an additional one returns
--   'plus_required' until they drop below 1 active or re-subscribe.
-- - Unfriended or blocked pairs are excluded from active-slot counts so stale
--   rows can never permanently lock a Free user's single slot.

-- 1. Weekly Challenges: enforce 1 active/outgoing challenge for Free users ---

create or replace function public.create_challenge(opponent uuid, p_metric text, today date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  new_id uuid;
  active_or_outgoing integer;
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

  if not public.user_has_lua_plus(me) then
    select count(*)::integer into active_or_outgoing
    from public.challenges c
    where not public.blocked_between(
            me,
            case when c.challenger_id = me then c.opponent_id else c.challenger_id end
          )
      and (
        (c.status = 'active' and me in (c.challenger_id, c.opponent_id) and c.end_day >= today)
        or (c.status = 'pending' and c.challenger_id = me and c.created_at >= now() - interval '7 days')
      );
    if active_or_outgoing >= 1 then
      return jsonb_build_object('status', 'plus_required');
    end if;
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

create or replace function public.respond_challenge(p_challenge_id uuid, accept boolean, today date)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  row_rec public.challenges;
  active_count integer;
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

    if not public.user_has_lua_plus(me) then
      select count(*)::integer into active_count
      from public.challenges c
      where c.status = 'active'
        and me in (c.challenger_id, c.opponent_id)
        and c.end_day >= today
        and not public.blocked_between(
              me,
              case when c.challenger_id = me then c.opponent_id else c.challenger_id end
            );
      if active_count >= 1 then
        return 'plus_required';
      end if;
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

-- 2. Shared Streaks: enforce 1 active/outgoing shared streak for Free users --

create or replace function public.request_shared_streak(friend uuid)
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
  active_count integer;
  active_or_outgoing integer;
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

    -- Accepting friend's pending invite: check Free 1-active limit.
    if not public.user_has_lua_plus(me) then
      select count(*)::integer into active_count
      from public.shared_streaks s
      where s.status = 'active'
        and me in (s.user_a, s.user_b)
        and not public.blocked_between(me, case when s.user_a = me then s.user_b else s.user_a end)
        and exists (
          select 1 from public.friendships f
          where f.status = 'accepted'
            and ((f.requester = me and f.addressee = case when s.user_a = me then s.user_b else s.user_a end)
              or (f.addressee = me and f.requester = case when s.user_a = me then s.user_b else s.user_a end))
        );
      if active_count >= 1 then
        return 'plus_required';
      end if;
    end if;

    update public.shared_streaks
    set status = 'active', accepted_at = now()
    where user_a = a and user_b = b;
    return 'accepted';
  end if;

  -- Creating a new outgoing invite: count active + outgoing pending streaks.
  if not public.user_has_lua_plus(me) then
    select count(*)::integer into active_or_outgoing
    from public.shared_streaks s
    where (
        (s.status = 'active' and me in (s.user_a, s.user_b))
        or (s.status = 'pending' and s.requested_by = me)
      )
      and not public.blocked_between(me, case when s.user_a = me then s.user_b else s.user_a end)
      and exists (
        select 1 from public.friendships f
        where f.status = 'accepted'
          and ((f.requester = me and f.addressee = case when s.user_a = me then s.user_b else s.user_a end)
            or (f.addressee = me and f.requester = case when s.user_a = me then s.user_b else s.user_a end))
      );
    if active_or_outgoing >= 1 then
      return 'plus_required';
    end if;
  end if;

  insert into public.shared_streaks (user_a, user_b, status, requested_by)
  values (a, b, 'pending', me);
  return 'requested';
end;
$$;

drop function if exists public.respond_shared_streak(uuid, boolean);

create function public.respond_shared_streak(friend uuid, accept boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  a uuid := least(me, friend);
  b uuid := greatest(me, friend);
  existing public.shared_streaks;
  active_count integer;
begin
  if me is null then
    raise exception 'not signed in';
  end if;

  select * into existing
  from public.shared_streaks
  where user_a = a and user_b = b and status = 'pending' and requested_by <> me;

  if not found then
    return 'not_found';
  end if;

  if accept then
    if public.blocked_between(me, friend) then
      delete from public.shared_streaks where user_a = a and user_b = b;
      return 'not_found';
    end if;

    if not public.user_has_lua_plus(me) then
      select count(*)::integer into active_count
      from public.shared_streaks s
      where s.status = 'active'
        and me in (s.user_a, s.user_b)
        and not public.blocked_between(me, case when s.user_a = me then s.user_b else s.user_a end)
        and exists (
          select 1 from public.friendships f
          where f.status = 'accepted'
            and ((f.requester = me and f.addressee = case when s.user_a = me then s.user_b else s.user_a end)
              or (f.addressee = me and f.requester = case when s.user_a = me then s.user_b else s.user_a end))
        );
      if active_count >= 1 then
        return 'plus_required';
      end if;
    end if;

    update public.shared_streaks
    set status = 'active', accepted_at = now()
    where user_a = a and user_b = b;
    return 'accepted';
  else
    delete from public.shared_streaks
    where user_a = a and user_b = b and status = 'pending' and requested_by <> me;
    return 'declined';
  end if;
end;
$$;

revoke execute on function public.create_challenge(uuid, text, date) from public, anon;
revoke execute on function public.respond_challenge(uuid, boolean, date) from public, anon;
revoke execute on function public.request_shared_streak(uuid) from public, anon;
revoke execute on function public.respond_shared_streak(uuid, boolean) from public, anon;

grant execute on function public.create_challenge(uuid, text, date) to authenticated;
grant execute on function public.respond_challenge(uuid, boolean, date) to authenticated;
grant execute on function public.request_shared_streak(uuid) to authenticated;
grant execute on function public.respond_shared_streak(uuid, boolean) to authenticated;
