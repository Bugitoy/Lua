-- Stage 1: Side-by-side friend comparison card, synced Lua health & challenge
-- trophy counter on profiles, and daily cheers (1 per friend per day).

-- 1. Profile fields for Lua's live health and challenge trophy count ----------

alter table public.profiles
  add column if not exists health_ratio double precision not null default 1.0,
  add column if not exists challenge_wins integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_health_ratio_range'
  ) then
    alter table public.profiles
      add constraint profiles_health_ratio_range check (health_ratio >= 0 and health_ratio <= 1);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_challenge_wins_positive'
  ) then
    alter table public.profiles
      add constraint profiles_challenge_wins_positive check (challenge_wins >= 0);
  end if;
end $$;

-- Users sync their own health_ratio from the phone; challenge_wins is server-only.
grant update (health_ratio) on public.profiles to authenticated;

-- 2. Update list_friends to include health_ratio and challenge_wins -----------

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

-- 3. Cheers table (1 cheer per friend per sender local day) -------------------

create table public.cheers (
  id bigint generated always as identity primary key,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  day date not null,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint cheers_not_self check (sender_id <> recipient_id),
  constraint cheers_once_per_day unique (sender_id, recipient_id, day)
);

create index cheers_recipient_unclaimed_idx
  on public.cheers (recipient_id, created_at desc)
  where claimed_at is null;

create index cheers_recipient_day_idx
  on public.cheers (recipient_id, day);

alter table public.cheers enable row level security;
revoke all on public.cheers from anon, authenticated;

-- 4. RPCs: friend card, send cheer, claim incoming cheers ---------------------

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

-- Sends a cheer to an accepted friend (at most once per sender's local day).
-- Returns 'sent', 'already_cheered' or 'not_friends'.
create function public.send_cheer(target uuid, today date)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  inserted_id bigint;
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  if target is null or target = me then
    return 'not_friends';
  end if;
  if public.blocked_between(me, target) then
    return 'not_friends';
  end if;
  if not exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester = me and f.addressee = target)
        or (f.addressee = me and f.requester = target))
  ) then
    return 'not_friends';
  end if;

  insert into public.cheers (sender_id, recipient_id, day)
  values (me, target, today)
  on conflict (sender_id, recipient_id, day) do nothing
  returning id into inserted_id;

  if inserted_id is null then
    return 'already_cheered';
  end if;
  return 'sent';
end;
$$;

-- Atomically claims all unclaimed cheers for the caller and returns recent
-- senders (last 7 days) so the app can heal Lua and greet the user.
create function public.claim_incoming_cheers()
returns table (
  id bigint,
  sender_id uuid,
  sender_name text,
  sender_username text,
  created_at timestamptz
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
      update public.cheers c
      set claimed_at = now()
      where c.recipient_id = me
        and c.claimed_at is null
      returning c.id, c.sender_id, c.created_at
    )
    select
      cl.id,
      cl.sender_id,
      coalesce(nullif(btrim(p.display_name), ''), p.username) as sender_name,
      p.username as sender_username,
      cl.created_at
    from claimed cl
    join public.profiles p on p.id = cl.sender_id
    where cl.created_at > now() - interval '7 days'
    order by cl.created_at desc;
end;
$$;

revoke execute on function public.get_friend_card(uuid, date) from public, anon;
revoke execute on function public.send_cheer(uuid, date) from public, anon;
revoke execute on function public.claim_incoming_cheers() from public, anon;
grant execute on function public.get_friend_card(uuid, date) to authenticated;
grant execute on function public.send_cheer(uuid, date) to authenticated;
grant execute on function public.claim_incoming_cheers() to authenticated;
