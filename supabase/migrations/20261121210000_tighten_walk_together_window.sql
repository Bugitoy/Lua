-- Tighten the Walk-Together bonus window from 15 minutes (900 s) to 5 minutes (300 s)
-- so friends genuinely arrive together while still allowing minor GPS lag.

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
