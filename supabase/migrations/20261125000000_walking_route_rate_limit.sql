-- Server-side rate limiting for the `walking-route` Edge Function so no caller
-- (signed-in or anonymous) can abuse the paid Google Routes API.
-- Locked down strictly to `service_role`; clients cannot read or modify buckets.

create table if not exists public.walking_route_rate_limits (
  bucket_key text primary key,
  window_start timestamptz not null default now(),
  request_count integer not null default 1,
  constraint walking_route_rate_limits_count_positive check (request_count >= 0)
);

alter table public.walking_route_rate_limits enable row level security;

revoke all on public.walking_route_rate_limits from public, anon, authenticated;

-- Atomically checks and consumes one request from `p_bucket` within a fixed window.
-- Resets the window when expired; increments only if under `p_max_requests`.
create or replace function public.consume_walking_route_quota(
  p_bucket text,
  p_window_seconds integer,
  p_max_requests integer
)
returns table (
  allowed boolean,
  remaining integer,
  retry_after_seconds integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_window interval := make_interval(secs => greatest(1, p_window_seconds));
  v_start timestamptz;
  v_count integer;
begin
  if p_bucket is null or char_length(p_bucket) = 0 or p_max_requests <= 0 then
    return query select false, 0, greatest(1, p_window_seconds);
    return;
  end if;

  insert into public.walking_route_rate_limits (bucket_key, window_start, request_count)
  values (p_bucket, v_now, 1)
  on conflict (bucket_key) do update
    set
      window_start = case
        when public.walking_route_rate_limits.window_start + v_window <= v_now
          then v_now
        else public.walking_route_rate_limits.window_start
      end,
      request_count = case
        when public.walking_route_rate_limits.window_start + v_window <= v_now
          then 1
        else least(p_max_requests + 1, public.walking_route_rate_limits.request_count + 1)
      end
  returning
    public.walking_route_rate_limits.window_start,
    public.walking_route_rate_limits.request_count
  into v_start, v_count;

  -- Opportunistically prune old buckets (~1% of calls) so the table stays tiny.
  if random() < 0.01 then
    delete from public.walking_route_rate_limits
    where window_start < v_now - interval '2 days';
  end if;

  if v_count <= p_max_requests then
    return query select
      true,
      greatest(0, p_max_requests - v_count),
      0;
  else
    return query select
      false,
      0,
      greatest(1, ceil(extract(epoch from ((v_start + v_window) - v_now)))::integer);
  end if;
end;
$$;

revoke all on function public.consume_walking_route_quota(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_walking_route_quota(text, integer, integer)
  to service_role;
