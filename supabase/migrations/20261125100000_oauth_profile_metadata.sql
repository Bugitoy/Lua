-- Pull display_name from OAuth providers (e.g., Google's full_name / name)
-- when a user signs up via social login instead of email/password.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  wanted text := new.raw_user_meta_data ->> 'username';
  shown text := nullif(
    btrim(
      coalesce(
        new.raw_user_meta_data ->> 'display_name',
        new.raw_user_meta_data ->> 'full_name',
        new.raw_user_meta_data ->> 'name',
        ''
      )
    ),
    ''
  );
begin
  if wanted is null
    or wanted !~ '^[A-Za-z0-9_]{2,30}$'
    or exists (select 1 from public.profiles p where lower(p.username) = lower(wanted))
  then
    wanted := 'lua_' || substr(replace(new.id::text, '-', ''), 1, 10);
  end if;

  insert into public.profiles (id, username, display_name)
  values (new.id, wanted, left(coalesce(shown, wanted), 40));

  insert into public.friend_codes (user_id, code)
  values (new.id, public.new_friend_code());

  return new;
end;
$$;
