-- Cedar Park statuses update by themselves from Macy's sheet (Becky 12/22: "this MUST be a live form").
-- Cron calls edge function cp-sheet-sync, which has api/cp-statuses.js read the sheet and saves the rows here.
set local lock_timeout = '3s';
alter table public.cp_avail_loads add column checked_at timestamptz, add column etag text, add column skipped integer not null default 0;

-- "loaded_at" is the last time the statuses were known to match the sheet. Stale = no successful check for 15 minutes.
create or replace function public._cp_avail_state() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce((
    select jsonb_build_object('loaded_at', l.ok_at, 'rules', l.rule_count, 'source', l.source, 'skipped', l.skipped,
      'by', (select full_name from public.profiles where id = l.loaded_by),
      'state', case when (l.ok_at at time zone 'America/Chicago')::date < (now() at time zone 'America/Chicago')::date then 'old_day'
                    when l.ok_at < now() - interval '15 minutes' then 'stale' else 'ok' end)
    from (select *, greatest(loaded_at, checked_at) as ok_at from public.cp_avail_loads order by id desc limit 1) l), jsonb_build_object('state', 'none'))
$$;

-- p_rows null = the sheet has not changed since the last read. No rows at all is treated as a bad read and changes nothing.
create function public.cp_avail_sync(p_rows jsonb, p_etag text, p_skipped integer default 0) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_today date := (now() at time zone 'America/Chicago')::date; n integer; v_last public.cp_avail_loads;
begin
  lock table public.cp_avail_rules in exclusive mode;
  select * into v_last from public.cp_avail_loads order by id desc limit 1;
  if p_rows is null then
    if v_last.etag is distinct from p_etag then raise exception 'The last read is not the current sheet.'; end if;
    update public.cp_avail_loads set checked_at = now() where id = v_last.id;
    return public._cp_avail_state();
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 20000 then raise exception 'The sheet gave no usable rows.'; end if;
  delete from public.cp_avail_rules where true;
  insert into public.cp_avail_rules (seq, day, timeframe, scope, territory, zip, status, note)
  select x.ord::int, (x.r->>'d')::date, x.r->>'tf', x.r->>'s', nullif(x.r->>'terr', ''), nullif(x.r->>'zip', ''), nullif(x.r->>'st', ''), nullif(left(x.r->>'note', 500), '')
  from jsonb_array_elements(p_rows) with ordinality x(r, ord) where (x.r->>'d')::date >= v_today;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'The sheet has no rows from today on.'; end if;
  insert into public.cp_avail_loads (source, rule_count, first_day, last_day, etag, skipped, checked_at)
  select 'sheet', n, min(day), max(day), p_etag, coalesce(p_skipped, 0), now() from public.cp_avail_rules;
  return public._cp_avail_state();
end $$;
revoke all on function public.cp_avail_sync(jsonb, text, integer) from public, anon, authenticated;
grant execute on function public.cp_avail_sync(jsonb, text, integer) to service_role;
