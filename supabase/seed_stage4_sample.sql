-- Stage 4 sample data for testing Co-op Goals, Walk-Together Bonus,
-- and Active Co-op Study Sessions between Kingmayhem and Bugitoy.
-- Safe to re-run (idempotent).

do $$
declare
  u_king uuid := 'f7003cf7-020d-40c4-8ff7-6c9619be3ace'; -- Kingmayhem
  u_bugi uuid := 'e10d722c-508c-4704-aa27-27e5531ffeef'; -- Bugitoy
  d_today date := current_date;
  d_tomorrow date := current_date + 1;
begin
  -- Clean previous sample invites so re-running doesn't duplicate them
  delete from public.coop_invites
  where (sender_id in (u_king, u_bugi) and recipient_id in (u_king, u_bugi))
    and title in (
      'Study session at Langsam Library',
      'Afternoon coffee walk',
      'Morning gym session'
    );

  -- 1. Incoming pending co-op invite (Bugitoy -> Kingmayhem) for today
  insert into public.coop_invites (
    sender_id, recipient_id, day, title, place_name,
    latitude, longitude, scheduled_time, scheduled_minutes, theme_key, status
  ) values (
    u_bugi, u_king, d_today,
    'Study session at Langsam Library', 'Langsam Library',
    39.1339, -84.5159, '4:00 PM', 960, 'academic', 'pending'
  );

  -- 2. Outgoing pending co-op invite (Kingmayhem -> Bugitoy) for today
  insert into public.coop_invites (
    sender_id, recipient_id, day, title, place_name,
    latitude, longitude, scheduled_time, scheduled_minutes, theme_key, status
  ) values (
    u_king, u_bugi, d_today,
    'Afternoon coffee walk', 'Rohs Street Cafe',
    39.1286, -84.5197, '5:30 PM', 1050, 'social', 'pending'
  );

  -- 3. Accepted co-op goal for tomorrow (shows the "Joined" badge in Friends)
  insert into public.coop_invites (
    sender_id, recipient_id, day, title, place_name,
    latitude, longitude, scheduled_time, scheduled_minutes, theme_key, status, responded_at
  ) values (
    u_bugi, u_king, d_tomorrow,
    'Morning gym session', 'Campus Recreation Center',
    39.1325, -84.5152, '9:00 AM', 540, null, 'accepted', now()
  );

  -- 4. Unclaimed Co-op Goal (+50 XP) & Walk-Together (+35 XP) bonuses for today
  --    Whichever account foregrounds Lua will immediately see the "+85 XP" banner!
  delete from public.coop_bonuses
  where day = d_today
    and recipient_id in (u_king, u_bugi)
    and friend_id in (u_king, u_bugi);

  insert into public.coop_bonuses (recipient_id, friend_id, day, kind, place_name, xp, claimed_at)
  values
    (u_king, u_bugi, d_today, 'coop_goal', 'Langsam Library', 50, null),
    (u_king, u_bugi, d_today, 'walk_together', 'Langsam Library', 35, null),
    (u_bugi, u_king, d_today, 'coop_goal', 'Langsam Library', 50, null),
    (u_bugi, u_king, d_today, 'walk_together', 'Langsam Library', 35, null)
  on conflict on constraint coop_bonuses_once_per_pair_day_kind do update
    set claimed_at = null,
        created_at = now();

  -- 5. Friend arrival pins & live active study sessions for today
  insert into public.arrival_pins (user_id, day, goal_id, place_name, latitude, longitude, arrived_at)
  values
    (u_bugi, d_today, 'sample-coop-lib', 'Langsam Library', 39.1339, -84.5159, now() - interval '3 minutes'),
    (u_king, d_today, 'sample-coop-cafe', 'Rohs Street Cafe', 39.1286, -84.5197, now() - interval '5 minutes')
  on conflict (user_id, day, goal_id) where goal_id is not null do update
    set arrived_at = excluded.arrived_at,
        latitude = excluded.latitude,
        longitude = excluded.longitude;

  insert into public.active_study_sessions (user_id, day, place_name, latitude, longitude, mode, started_at, heartbeat_at)
  values
    (u_bugi, d_today, 'Langsam Library', 39.1339, -84.5159, 'work', now() - interval '4 minutes', now()),
    (u_king, d_today, 'Rohs Street Cafe', 39.1286, -84.5197, 'work', now() - interval '4 minutes', now())
  on conflict (user_id) do update
    set day = excluded.day,
        place_name = excluded.place_name,
        latitude = excluded.latitude,
        longitude = excluded.longitude,
        mode = excluded.mode,
        heartbeat_at = now();
end $$;
