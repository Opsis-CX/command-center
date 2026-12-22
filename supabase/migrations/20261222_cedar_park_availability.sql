-- Cedar Park availability lookup (Becky 12/22). Admin settings only for now.
-- Everything is reached through the functions below; the tables have RLS on and no policies.

set local lock_timeout = '3s';

create table public.cp_avail_zips (
  zip text primary key check (zip ~ '^[0-9]{5}$'),
  territory text not null,
  trip_zone text not null default 'Zone 1',
  trip_charge integer not null default 55
);
create table public.cp_avail_rules (
  seq integer primary key,
  day date not null,
  timeframe text not null,
  scope text not null check (scope in ('zip','territory')),
  territory text,
  zip text,
  status text,
  note text
);
create index cp_avail_rules_day on public.cp_avail_rules (day);
create table public.cp_avail_loads (
  id bigint generated always as identity primary key,
  loaded_at timestamptz not null default now(),
  loaded_by uuid references public.profiles(id) on delete set null,
  source text not null default 'paste',
  rule_count integer not null,
  first_day date,
  last_day date
);
create table public.cp_avail_lookups (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  zip text not null,
  territory text,
  job_type text,
  day date,
  slot text,
  status text not null,
  data_loaded_at timestamptz,
  outcome text check (outcome in ('booked','not_booked','transferred')),
  outcome_at timestamptz
);
create index cp_avail_lookups_at on public.cp_avail_lookups (at desc);

alter table public.cp_avail_zips enable row level security;
alter table public.cp_avail_rules enable row level security;
alter table public.cp_avail_loads enable row level security;
alter table public.cp_avail_lookups enable row level security;
revoke all on public.cp_avail_zips, public.cp_avail_rules, public.cp_avail_loads, public.cp_avail_lookups from anon, authenticated;

insert into public.cp_avail_zips (zip, territory) values
  ('78746','MAIN'), ('78741','MAIN'), ('78742','MAIN'), ('78749','MAIN'), ('78745','MAIN'), ('78748','MAIN'), ('78744','MAIN'), ('78747','MAIN'),
  ('78736','MAIN'), ('78735','MAIN'), ('78737','MAIN'), ('78739','MAIN'), ('78733','MAIN'), ('78704','MAIN'), ('78703','MAIN'), ('78705','MAIN'),
  ('78701','MAIN'), ('78702','MAIN'), ('78709','MAIN'), ('78722','MAIN'), ('78723','MAIN'), ('78724','MAIN'), ('78725','MAIN'), ('78721','MAIN'),
  ('78652','MAIN'), ('78719','MAIN'), ('78617','MAIN'), ('78640','MAIN'), ('78610','MAIN'), ('78602','MAIN'), ('78612','MAIN'), ('78712','MAIN'),
  ('78717','MAIN'), ('78726','MAIN'), ('78727','MAIN'), ('78728','MAIN'), ('78729','MAIN'), ('78656','MAIN'), ('78730','MAIN'), ('78731','MAIN'),
  ('78732','MAIN'), ('78734','MAIN'), ('78738','MAIN'), ('78750','MAIN'), ('78751','MAIN'), ('78752','MAIN'), ('78753','MAIN'), ('78754','MAIN'),
  ('78756','MAIN'), ('78757','MAIN'), ('78758','MAIN'), ('78759','MAIN'), ('78613','MAIN'), ('78626','MAIN'), ('78627','MAIN'), ('78628','MAIN'),
  ('78633','MAIN'), ('78634','MAIN'), ('78641','MAIN'), ('76537','MAIN'), ('78642','MAIN'), ('78646','MAIN'), ('78660','MAIN'), ('78664','MAIN'),
  ('78665','MAIN'), ('78681','MAIN'), ('78682','MAIN'), ('78666','MAIN'), ('78667','MAIN'), ('78621','MAIN'), ('78653','MAIN'), ('78953','MAIN'),
  ('78619','MAIN'), ('78676','MAIN'), ('78650','MAIN'), ('76543','MAIN'), ('78615','MAIN'), ('76574','MAIN'), ('76571','MAIN'), ('78644','MAIN'),
  ('78622','MAIN'),
  ('78605','MARBLE FALLS'), ('78607','MARBLE FALLS'), ('78609','MARBLE FALLS'), ('78611','MARBLE FALLS'), ('78620','MARBLE FALLS'), ('78624','MARBLE FALLS'), ('78635','MARBLE FALLS'), ('78636','MARBLE FALLS'),
  ('78639','MARBLE FALLS'), ('78643','MARBLE FALLS'), ('78654','MARBLE FALLS'), ('78657','MARBLE FALLS'), ('78663','MARBLE FALLS'), ('78669','MARBLE FALLS'), ('78671','MARBLE FALLS'), ('78672','MARBLE FALLS'),
  ('78675','MARBLE FALLS'), ('76550','MARBLE FALLS'), ('78645','MARBLE FALLS'), ('76539','MARBLE FALLS');

insert into public.perm_catalog (key, module, module_label, module_group, action, label, scopeable, sort, min_level) values
  ('cpavail.setup', 'cpavail_setup', 'Cedar Park availability', 'Admin settings', 'view', 'Open Cedar Park availability and look up zips', false, 1620, 'user'),
  ('cpavail.setup_load', 'cpavail_setup', 'Cedar Park availability', 'Admin settings', 'edit', 'Update the dispatch rules', false, 1621, 'user'),
  ('cpavail.setup_activity', 'cpavail_setup', 'Cedar Park availability', 'Admin settings', 'view', 'See who looked up what', false, 1622, 'user');

-- How current the rules are. none / old_day = statuses are hidden, because "no rule" would otherwise read as Open.
create function public._cp_avail_state() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce((
    select jsonb_build_object('loaded_at', l.loaded_at, 'rules', l.rule_count, 'source', l.source,
      'by', (select full_name from public.profiles where id = l.loaded_by),
      'state', case when (l.loaded_at at time zone 'America/Chicago')::date < (now() at time zone 'America/Chicago')::date then 'old_day'
                    when l.loaded_at < now() - interval '30 minutes' then 'stale' else 'ok' end)
    from public.cp_avail_loads l order by l.id desc limit 1), jsonb_build_object('state', 'none'))
$$;

-- Priority from the sheet's Instructions tab: zip exact, zip ALL, territory exact, territory ALL, else OPEN.
-- Inside a level the last row on the sheet wins, like the sheet's own lookup.
create function public._cp_avail_status(p_zip text, p_terr text, p_type text, p_day date, p_slot text)
returns table (status text, note text) language sql stable security definer set search_path to 'public' as $$
  with m as (
    select distinct on (t.tier) t.tier, r.status, r.note
    from public.cp_avail_rules r
    cross join lateral (select case
        when r.scope = 'zip' and r.zip = p_zip then case when r.timeframe = upper(p_slot || ' ' || p_type) then 1 when r.timeframe in ('ALL', upper('ALL ' || p_type)) then 2 end
        when r.scope = 'territory' and r.territory = p_terr then case when r.timeframe = upper(p_slot || ' ' || p_type) then 3 when r.timeframe in ('ALL', upper('ALL ' || p_type)) then 4 end
      end as tier) t
    where r.day = p_day and t.tier is not null
    order by t.tier, r.seq desc
  ), w as (select m.status, m.note from m where m.status is not null order by m.tier limit 1)
  select w.status, w.note from w
  union all select 'OPEN', null where not exists (select 1 from w)
$$;

create function public.cp_avail_lookup(p_zip text default null, p_type text default 'Residential', p_from date default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_state jsonb; z public.cp_avail_zips; v_today date := (now() at time zone 'America/Chicago')::date; v_from date; v_days jsonb;
begin
  if not public.qa_box('cpavail.setup') then raise exception 'You do not have access to Cedar Park availability.' using errcode = '42501'; end if;
  if p_type not in ('Residential','Commercial') then raise exception 'Pick Residential or Commercial.'; end if;
  v_state := public._cp_avail_state() || jsonb_build_object('today', v_today);
  if p_zip is null then return v_state; end if;
  select * into z from public.cp_avail_zips where zip = p_zip;
  if not found then return v_state || jsonb_build_object('found', false); end if;
  v_from := least(greatest(coalesce(p_from, v_today), v_today), v_today + 180);
  if v_state->>'state' not in ('none','old_day') then
    select jsonb_agg(jsonb_build_object('day', d.day,
        'AM', (select jsonb_build_object('status', s.status, 'note', s.note) from public._cp_avail_status(z.zip, z.territory, p_type, d.day, 'AM') s),
        'PM', (select jsonb_build_object('status', s.status, 'note', s.note) from public._cp_avail_status(z.zip, z.territory, p_type, d.day, 'PM') s)) order by d.day)
      into v_days
    from (select g::date as day from generate_series(v_from, v_from + 7, interval '1 day') g where extract(isodow from g) <> 7 order by g limit 6) d;
  end if;
  return v_state || jsonb_build_object('found', true, 'territory', z.territory, 'trip_zone', z.trip_zone, 'trip_charge', z.trip_charge, 'from', v_from, 'days', coalesce(v_days, '[]'::jsonb));
end $$;

-- Saves one lookup under the signed-in person. The status is worked out here, not sent by the browser.
create function public.cp_avail_log(p_zip text, p_type text default null, p_day date default null, p_slot text default null)
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare v_state jsonb; z public.cp_avail_zips; v_status text; v bigint;
begin
  if not public.qa_box('cpavail.setup') then raise exception 'You do not have access to Cedar Park availability.' using errcode = '42501'; end if;
  if p_zip is null or p_zip !~ '^[0-9]{5}$' then raise exception 'Enter a 5-digit zip.'; end if;
  v_state := public._cp_avail_state();
  select * into z from public.cp_avail_zips where zip = p_zip;
  if not found then v_status := 'ZIP NOT FOUND';
  else
    if p_day is null or p_type not in ('Residential','Commercial') or p_slot not in ('AM','PM') or p_type is null or p_slot is null then raise exception 'Pick a job type, day and time.'; end if;
    if v_state->>'state' in ('none','old_day') then raise exception 'The dispatch rules are not loaded for today.'; end if;
    select s.status into v_status from public._cp_avail_status(z.zip, z.territory, p_type, p_day, p_slot) s;
  end if;
  insert into public.cp_avail_lookups (profile_id, zip, territory, job_type, day, slot, status, data_loaded_at)
  values (auth.uid(), p_zip, z.territory, case when z.zip is not null then p_type end, case when z.zip is not null then p_day end,
          case when z.zip is not null then p_slot end, v_status, (v_state->>'loaded_at')::timestamptz)
  returning id into v;
  return v;
end $$;

create function public.cp_avail_outcome(p_id bigint, p_outcome text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.qa_box('cpavail.setup') then raise exception 'You do not have access to Cedar Park availability.' using errcode = '42501'; end if;
  update public.cp_avail_lookups set outcome = p_outcome, outcome_at = now() where id = p_id and profile_id = auth.uid();
  if not found then raise exception 'That lookup was not found.'; end if;
end $$;

-- Replaces the rules from today on. p_rows: [{d, tf, s, terr, zip, st, note}] in sheet order.
create function public.cp_avail_load(p_rows jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_today date := (now() at time zone 'America/Chicago')::date; n integer;
begin
  if not public.qa_box('cpavail.setup_load') then raise exception 'You need the "Update the dispatch rules" box.' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'No rules were sent.'; end if;
  if jsonb_array_length(p_rows) > 10000 then raise exception 'That is more than 10,000 rows. Copy only the rows from today on.'; end if;
  lock table public.cp_avail_rules in exclusive mode;
  delete from public.cp_avail_rules where true;
  insert into public.cp_avail_rules (seq, day, timeframe, scope, territory, zip, status, note)
  select x.ord::int, (x.r->>'d')::date, upper(regexp_replace(btrim(x.r->>'tf'), '\s+', ' ', 'g')), x.r->>'s',
         nullif(upper(btrim(x.r->>'terr')), ''), nullif(btrim(x.r->>'zip'), ''),
         nullif(upper(regexp_replace(btrim(x.r->>'st'), '\s+', ' ', 'g')), ''), nullif(left(btrim(x.r->>'note'), 500), '')
  from jsonb_array_elements(p_rows) with ordinality x(r, ord)
  where (x.r->>'d')::date >= v_today;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'None of those rules are for today or later, so nothing was changed.'; end if;
  insert into public.cp_avail_loads (loaded_by, rule_count, first_day, last_day)
  select auth.uid(), n, min(day), max(day) from public.cp_avail_rules;
  return public._cp_avail_state();
end $$;

-- Who looked up what. Dates are Eastern.
create function public.cp_avail_activity(p_from date, p_to date, p_profile uuid default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v jsonb;
begin
  if not public.qa_box('cpavail.setup_activity') then raise exception 'You need the "See who looked up what" box.' using errcode = '42501'; end if;
  with b as (
    select l.*, p.full_name from public.cp_avail_lookups l join public.profiles p on p.id = l.profile_id
    where l.at >= (p_from::timestamp at time zone 'America/New_York') and l.at < ((p_to + 1)::timestamp at time zone 'America/New_York')
  ), f as (select * from b where p_profile is null or profile_id = p_profile)
  select jsonb_build_object(
    'lookups', (select count(*) from f), 'people', (select count(distinct profile_id) from f),
    'booked', (select count(*) from f where outcome = 'booked'),
    'flagged', (select count(*) from f where outcome = 'booked' and status = 'OVERBOOKED'),
    'who', (select coalesce(jsonb_agg(jsonb_build_object('id', w.profile_id, 'name', w.full_name) order by w.full_name), '[]') from (select distinct profile_id, full_name from b) w),
    'rows', (select coalesce(jsonb_agg(to_jsonb(r) order by r.at desc), '[]') from (select id, at, full_name as name, zip, job_type, day, slot, status, outcome from f order by at desc limit 500) r)
  ) into v;
  return v;
end $$;

revoke all on function public._cp_avail_state(), public._cp_avail_status(text, text, text, date, text) from public, anon, authenticated;
revoke all on function public.cp_avail_lookup(text, text, date), public.cp_avail_log(text, text, date, text), public.cp_avail_outcome(bigint, text), public.cp_avail_load(jsonb), public.cp_avail_activity(date, date, uuid) from public, anon;
grant execute on function public.cp_avail_lookup(text, text, date), public.cp_avail_log(text, text, date, text), public.cp_avail_outcome(bigint, text), public.cp_avail_load(jsonb), public.cp_avail_activity(date, date, uuid) to authenticated, service_role;
