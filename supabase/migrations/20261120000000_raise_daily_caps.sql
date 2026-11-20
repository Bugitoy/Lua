-- Raises the daily caps on friend requests (was 20) and reports (was 10) to
-- 1,000 each. No real person gets near that; it's only there to stop a
-- script from flooding someone with requests or filling the reports table.

create or replace function public.daily_request_limit()
returns integer
language sql
immutable
set search_path = ''
as $$ select 1000 $$;

-- Most reports one person can file in 24 hours.
create function public.daily_report_limit()
returns integer
language sql
immutable
set search_path = ''
as $$ select 1000 $$;

-- Saves a report for review; returns false once the daily cap is reached.
create or replace function public.report_user(target uuid, reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  them public.profiles;
begin
  if me is null then
    raise exception 'not signed in';
  end if;
  select * into them from public.profiles where id = target;
  if not found or target = me then
    raise exception 'no such user';
  end if;
  if (select count(*) from public.reports r
      where r.reporter = me and r.created_at > now() - interval '24 hours') >= public.daily_report_limit() then
    return false;
  end if;
  insert into public.reports (reporter, reported, reported_username, reported_display_name, reason)
  values (me, target, them.username, them.display_name, reason);
  return true;
end;
$$;
