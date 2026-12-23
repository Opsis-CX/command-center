-- Who's On: live call totals from Five9 (Becky 12/23). Written by edge fn five9-status with each status refresh.
alter table public.five9_status_meta add column if not exists totals jsonb, add column if not exists totals_at timestamptz;
create or replace function public.whos_on_totals() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public._whos_on_ok() then raise exception 'You don''t have access to Who''s On.' using errcode = '42501'; end if;
  return (select jsonb_build_object('at', totals_at, 'totals', totals) from public.five9_status_meta
    where id and (totals_at at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date);
end $$;
revoke all on function public.whos_on_totals() from public, anon;
grant execute on function public.whos_on_totals() to authenticated, service_role;
