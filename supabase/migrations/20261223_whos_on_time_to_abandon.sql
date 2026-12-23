-- Who's On: how long callers waited before hanging up (Becky 12/23). abandon_sec is filled by edge fn sync-hourly-calls (:35 each hour).
alter table public.f9_calls_today add column if not exists abandon_sec integer;
create or replace function public.whos_on_totals() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d date := (now() at time zone 'America/New_York')::date;
begin
  if not public._whos_on_ok() then raise exception 'You don''t have access to Who''s On.' using errcode = '42501'; end if;
  return (select jsonb_build_object('at', totals_at, 'totals', totals,
      'pids', coalesce((select jsonb_object_agg(lower(username), profile_id) from public.five9_status where profile_id is not null), '{}'::jsonb),
      'waits', coalesce((select jsonb_object_agg(campaign, jsonb_build_object('n', n, 'sum', s, 'max', m)) from (select campaign, count(*) n, sum(abandon_sec) s, max(abandon_sec) m
          from public.f9_calls_today where work_date = d and abandon_sec is not null and campaign is not null group by 1) w), '{}'::jsonb),
      'waits_at', (select max(synced_at) from public.f9_calls_today))
    from public.five9_status_meta where id and (totals_at at time zone 'America/New_York')::date = d);
end $$;
notify pgrst, 'reload schema';
