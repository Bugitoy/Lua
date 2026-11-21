-- Push notifications: each signed-in phone's Expo push token, per-user push
-- preferences synced from the Notification Settings screen, and a server-only
-- log used by the `send-push` Edge Function for deduplication and rate limits.

-- One row per device token. If another account signs in on the same phone,
-- `register_push_token` reassigns the token to the new account so pushes never
-- leak to the previous user.
create table public.push_tokens (
  token text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  platform text not null,
  locale text not null default 'en',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_tokens_format check (token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$'),
  constraint push_tokens_platform check (platform in ('android', 'ios')),
  constraint push_tokens_locale check (char_length(locale) between 2 and 16)
);

create index push_tokens_user_idx on public.push_tokens (user_id);

create trigger push_tokens_touch before update on public.push_tokens
  for each row execute function public.touch_updated_at();

-- Server copy of the user's push notification toggles. Missing row means all
-- switches are on (matching the app's defaults).
create table public.notification_settings (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  enabled boolean not null default true,
  friend_requests boolean not null default true,
  friend_accepted boolean not null default true,
  cheers boolean not null default true,
  challenges boolean not null default true,
  shared_streaks boolean not null default true,
  updated_at timestamptz not null default now()
);

create trigger notification_settings_touch before update on public.notification_settings
  for each row execute function public.touch_updated_at();

-- Audit / dedupe / rate-limit log written only by the `send-push` Edge Function
-- using the service role key.
create table public.push_log (
  id bigint generated always as identity primary key,
  sender_id uuid references public.profiles (id) on delete set null,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null,
  dedupe_key text,
  created_at timestamptz not null default now(),
  constraint push_log_kind check (
    kind in ('friend_request', 'friend_accepted', 'cheer', 'challenge', 'shared_streak_warning')
  )
);

create index push_log_sender_kind_idx on public.push_log (sender_id, kind, created_at desc);
create index push_log_recipient_kind_idx on public.push_log (recipient_id, kind, created_at desc);
create unique index push_log_dedupe_key_idx on public.push_log (dedupe_key) where dedupe_key is not null;

-- Row level security ---------------------------------------------------------

alter table public.push_tokens enable row level security;
alter table public.notification_settings enable row level security;
alter table public.push_log enable row level security;

create policy "Users can read their own push tokens"
  on public.push_tokens for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can read their own notification settings"
  on public.notification_settings for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can add their own notification settings"
  on public.notification_settings for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can change their own notification settings"
  on public.notification_settings for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on public.push_tokens, public.notification_settings, public.push_log from anon, authenticated;
grant select on public.push_tokens to authenticated;
grant select, insert on public.notification_settings to authenticated;
grant update (
  user_id,
  enabled,
  friend_requests,
  friend_accepted,
  cheers,
  challenges,
  shared_streaks
) on public.notification_settings to authenticated;

-- Token registration RPCs ----------------------------------------------------

-- Saves or refreshes the caller's Expo push token on this device.
create function public.register_push_token(
  p_token text,
  p_platform text,
  p_locale text default 'en'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  cleaned_token text := btrim(coalesce(p_token, ''));
  cleaned_locale text := left(coalesce(nullif(btrim(p_locale), ''), 'en'), 16);
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  if cleaned_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$' then
    raise exception 'invalid push token';
  end if;
  if p_platform not in ('android', 'ios') then
    raise exception 'invalid platform';
  end if;

  insert into public.push_tokens (token, user_id, platform, locale)
  values (cleaned_token, me, p_platform, cleaned_locale)
  on conflict (token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        locale = excluded.locale,
        updated_at = now();
end;
$$;

-- Removes this device's push token when signing out or turning notifications off.
create function public.unregister_push_token(p_token text)
returns void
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
  delete from public.push_tokens
  where token = btrim(coalesce(p_token, ''))
    and user_id = me;
end;
$$;

revoke execute on function public.register_push_token(text, text, text) from public, anon;
revoke execute on function public.unregister_push_token(text) from public, anon;
grant execute on function public.register_push_token(text, text, text) to authenticated;
grant execute on function public.unregister_push_token(text) to authenticated;
