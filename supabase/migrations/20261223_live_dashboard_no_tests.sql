-- Live Dashboard (was Who's On): leave out every test call (Becky 12/23).
-- A call into us is a test if it was marked "Test Call", the caller also made a marked test that day, or the caller is one of our own team's phones.
create or replace function public._f9_test_calls(p_day date) returns setof text language sql stable security definer set search_path to 'public' as $$
  with c as (select call_id, disposition, ani from public.f9_calls_today where work_date = p_day and campaign ~* '(inbound|overflow)'),
  team as (select distinct right(regexp_replace(phone, '\D', '', 'g'), 10) ph from public.profiles where is_active and length(regexp_replace(coalesce(phone,''), '\D', '', 'g')) >= 10)
  select call_id from c where disposition = 'Test Call' or ani in (select ani from c where disposition = 'Test Call' and ani is not null) or ani in (select ph from team)
  union select call_id from public.f9_calls_today where work_date = p_day and disposition = 'Test Call';
$$;
revoke all on function public._f9_test_calls(date) from public, anon, authenticated;

create or replace function public.whos_on_totals() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d date := (now() at time zone 'America/New_York')::date; t jsonb; r jsonb;
begin
  if not public._whos_on_ok() then raise exception 'You don''t have access to the Live Dashboard.' using errcode = '42501'; end if;
  select totals into t from public.five9_status_meta where id and (totals_at at time zone 'America/New_York')::date = d;
  if t is null then return null; end if;
  -- h = tests that weren't marked "Test Call" (Five9 counts those under their own outcome). Marked ones are already in "test".
  with h as (select f.campaign, f.agent_name, lower(coalesce(f.disposition,'')) dp, f.call_type ilike '3rd party%' xfer from public.f9_calls_today f
      where f.work_date = d and f.disposition is distinct from 'Test Call' and f.call_id in (select public._f9_test_calls(d))),
  hc as (select campaign, count(*)::int n, (count(*) filter (where dp in ('abandon','caller disconnected')))::int ab,
        (count(*) filter (where dp = 'transferred to 3rd party' or (xfer and dp = '' and agent_name is null)))::int third,
        (count(*) filter (where dp = 'transferred to brand' or (xfer and dp = '' and agent_name is not null)))::int brand,
        (count(*) filter (where dp in ('booked','brand call back scheduled','hot transfer','transferred to 3rd party')))::int bk, (count(*) filter (where dp = 'booked'))::int bo from h group by 1),
  ha as (select lower(s.username) u, count(*)::int n from h join public.five9_status s on lower(s.name) = lower(h.agent_name) group by 1),
  camp as (select k, jsonb_agg(x || jsonb_build_object('calls', greatest((x->>'calls')::int - (x->>'test')::int - coalesce(hc.n,0), 0), 'test', 0,
        'abandon', greatest((x->>'abandon')::int - coalesce(hc.ab,0), 0), 'third', greatest((x->>'third')::int - coalesce(hc.third,0), 0),
        'brand', greatest((x->>'brand')::int - coalesce(hc.brand,0), 0), 'booked', greatest((x->>'booked')::int - coalesce(hc.bk,0), 0), 'bookedOnly', greatest((x->>'bookedOnly')::int - coalesce(hc.bo,0), 0)))
        filter (where (x->>'calls')::int - (x->>'test')::int - coalesce(hc.n,0) > 0) j
      from (values ('inb'),('out')) v(k) cross join lateral jsonb_array_elements(t->k) x left join hc on hc.campaign = x->>'name' group by k),
  ag as (select jsonb_agg(x || jsonb_build_object('calls', greatest((x->>'calls')::int - (x->>'test')::int - coalesce(ha.n,0), 0), 'test', 0)) j
      from jsonb_array_elements(t->'agents') x left join ha on ha.u = x->>'username')
  select t || jsonb_build_object('inb', coalesce((select j from camp where k = 'inb'), '[]'::jsonb), 'out', coalesce((select j from camp where k = 'out'), '[]'::jsonb), 'agents', coalesce((select j from ag), '[]'::jsonb)) into r;
  return (select jsonb_build_object('at', totals_at, 'totals', r,
      'pids', coalesce((select jsonb_object_agg(lower(username), profile_id) from public.five9_status where profile_id is not null), '{}'::jsonb),
      'waits', coalesce((select jsonb_object_agg(campaign, jsonb_build_object('n', n, 'sum', s, 'max', m)) from (select campaign, count(*) n, sum(abandon_sec) s, max(abandon_sec) m
          from public.f9_calls_today where work_date = d and abandon_sec is not null and campaign is not null and call_id not in (select public._f9_test_calls(d)) group by 1) w), '{}'::jsonb),
      'waits_at', (select max(synced_at) from public.f9_calls_today))
    from public.five9_status_meta where id);
end $$;

-- "Usual calls" and the inbound list on whos_on_board: no test calls either.
do $$ declare s text := pg_get_functiondef('public.whos_on_board(date)'::regprocedure); n text; begin
  n := replace(s, 'coalesce(campaign,'''') not in (''[None]'',''GarageCo LSA'')', 'coalesce(campaign,'''') not in (''[None]'',''GarageCo LSA'') and call_id not in (select tc from unnest(array[d, d - 7, d - 14, d - 21, d - 28]) w, lateral public._f9_test_calls(w) tc)');
  if n = s then raise exception 'whos_on_board text not found'; end if;
  execute n;
end $$;
