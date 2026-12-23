-- Who's On board (Becky 12/23): who is scheduled, who is signed into Five9 and Ready, what the rest of the day looks like,
-- and whether the people coming up are certified for Cedar Park Overflow.
create table if not exists public.five9_status (
  username text primary key, name text, profile_id uuid references public.profiles(id) on delete set null,
  state text not null, reason text, since timestamptz, seen_at timestamptz not null default now());
create table if not exists public.five9_status_log (
  id bigint generated always as identity primary key, username text not null, name text, profile_id uuid,
  state text not null, reason text, started_at timestamptz not null, logged_at timestamptz not null default now(),
  unique (username, started_at, state));
create index if not exists five9_status_log_day on public.five9_status_log (started_at);
create table if not exists public.five9_status_meta (
  id boolean primary key default true check (id), started_at timestamptz, refreshed_at timestamptz, error text, own_login boolean not null default false);
insert into public.five9_status_meta (id) values (true) on conflict do nothing;
alter table public.five9_status enable row level security;
alter table public.five9_status_log enable row level security;
alter table public.five9_status_meta enable row level security;
revoke all on public.five9_status, public.five9_status_log, public.five9_status_meta from anon, authenticated;

create or replace function public._whos_on_ok() returns boolean language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null and (public.is_access_owner() or public.has_perm('schedule.tab_whos_on')
    or (not public._new_perms() and coalesce((select is_admin from public.profiles where id = auth.uid()), false)))
$$;

-- One caller at a time refreshes Five9 (shared by everyone watching). Returns true for the one that should do it.
create or replace function public.five9_status_claim(p_every int default 20) returns boolean language plpgsql security definer set search_path to 'public' as $$
begin
  update public.five9_status_meta set started_at = now()
   where id and (started_at is null or started_at < now() - make_interval(secs => greatest(p_every, 10)));
  return found;
end $$;

-- p = [{username,name,state,since,reason}] for everyone signed in. Five9 gives "since" in Pacific time.
create or replace function public.five9_status_ingest(p jsonb, p_own boolean) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  create temp table _s on commit drop as
    select lower(x->>'username') username, x->>'name' name, x->>'state' state, nullif(x->>'reason','') reason,
           coalesce((nullif(x->>'since',''))::timestamp at time zone 'America/Los_Angeles', now()) since,
           (select p2.id from public.profiles p2 where lower(p2.email) = lower(x->>'username') or lower(p2.full_name) = lower(x->>'name')
             order by p2.is_active desc, (lower(p2.email) = lower(x->>'username')) desc limit 1) pid
      from jsonb_array_elements(coalesce(p,'[]'::jsonb)) x where coalesce(x->>'username','') <> '';
  insert into public.five9_status_log (username, name, profile_id, state, reason, started_at)
    select username, name, pid, state, reason, since from _s on conflict do nothing;
  insert into public.five9_status_log (username, name, profile_id, state, started_at)
    select f.username, f.name, f.profile_id, 'Signed out', now() from public.five9_status f
     where f.state <> 'Signed out' and not exists (select 1 from _s where _s.username = f.username);
  update public.five9_status f set state = 'Signed out', reason = null, since = now(), seen_at = now()
     where f.state <> 'Signed out' and not exists (select 1 from _s where _s.username = f.username);
  insert into public.five9_status (username, name, profile_id, state, reason, since, seen_at)
    select username, name, pid, state, reason, since, now() from _s
    on conflict (username) do update set name = excluded.name, profile_id = excluded.profile_id, state = excluded.state,
      reason = excluded.reason, since = excluded.since, seen_at = now();
  update public.five9_status_meta set refreshed_at = now(), error = null, own_login = p_own where id;
  drop table _s;
end $$;
revoke all on function public.five9_status_claim(int), public.five9_status_ingest(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.five9_status_claim(int), public.five9_status_ingest(jsonb, boolean) to service_role;

create or replace function public.whos_on_board(p_day date default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare d date := coalesce(p_day, (now() at time zone 'America/New_York')::date); t0 timestamptz := d::timestamp at time zone 'America/New_York';
begin
  if not public._whos_on_ok() then raise exception 'You don''t have access to Who''s On.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'day', d, 'now', now(),
    'five9', (select jsonb_build_object('at', refreshed_at, 'error', error, 'own_login', own_login) from public.five9_status_meta where id),
    'listening', (select jsonb_build_object('who', p.full_name, 'agent', l.agent_name) from public.live_listen_sessions l left join public.profiles p on p.id = l.listener_id
        where l.status in ('starting','ringing','listening') and l.started_at > now() - interval '2 hours' order by l.started_at desc limit 1),
    'claims', coalesce((select jsonb_agg(jsonb_build_object('pid', p.id, 'name', p.full_name, 'photo', p.avatar_url, 'sid', s.id, 'title', s.title, 'kind', ct.name,
          's', to_char(b.start_time,'HH24:MI'), 'e', to_char(b.end_time,'HH24:MI'), 'status', c.status, 'in', c.checked_in_at, 'out', c.checked_out_at,
          'brk', exists (select 1 from public.shift_breaks k where k.claim_id = c.id and k.ended_at is null)) order by b.start_time, p.full_name)
        from public.shift_blocks b join public.schedules s on s.id = b.schedule_id and s.status = 'published' left join public.call_types ct on ct.id = s.call_type_id
        join public.shift_claims c on c.shift_block_id = b.id join public.profiles p on p.id = c.profile_id where b.block_date = d), '[]'::jsonb),
    'open', coalesce((select jsonb_agg(jsonb_build_object('title', s.title, 'kind', ct.name, 's', to_char(b.start_time,'HH24:MI'), 'e', to_char(b.end_time,'HH24:MI'), 'n', b.total_spots - x.n) order by b.start_time)
        from public.shift_blocks b join public.schedules s on s.id = b.schedule_id and s.status = 'published' left join public.call_types ct on ct.id = s.call_type_id
        cross join lateral (select count(*)::int n from public.shift_claims c where c.shift_block_id = b.id) x
        where b.block_date = d and b.total_spots > x.n and ct.name in ('Appointment Setting','LSA Chat')), '[]'::jsonb),
    'status', coalesce((select jsonb_agg(jsonb_build_object('pid', f.profile_id, 'name', coalesce(p.full_name, f.name), 'photo', p.avatar_url, 'state', f.state, 'reason', f.reason, 'since', f.since)) from public.five9_status f
        left join public.profiles p on p.id = f.profile_id where f.state <> 'Signed out' or f.since > t0), '[]'::jsonb),
    'log', coalesce((select jsonb_agg(jsonb_build_object('pid', l.profile_id, 'name', l.name, 'state', l.state, 'reason', l.reason, 'at', l.started_at) order by l.started_at) from public.five9_status_log l
        where l.started_at >= t0 and l.started_at < t0 + interval '1 day'), '[]'::jsonb),
    'overflow', coalesce((select jsonb_object_agg(r.profile_id, r.status) from public.agent_cert_records r join public.certifications c on c.id = r.certification_id
        where c.course_id = 'c891279b-f762-42a9-a59a-d0e78e0e50c6' and c.active is not false), '{}'::jsonb),
    'calls', coalesce((select jsonb_agg(x order by x.n desc) from (select campaign, count(*)::int n, (count(*) filter (where agent_name is not null))::int answered,
          (count(*) filter (where agent_name is null and coalesce(disposition,'') ilike '%3rd party%'))::int sent_on
        from public.f9_calls_today where work_date = d and (call_type ilike 'inbound' or (call_type ilike '3rd party%' and campaign ~* '(inbound|overflow)')) and coalesce(campaign,'') not in ('[None]','GarageCo LSA') group by 1) x), '[]'::jsonb),
    'calls_at', (select max(synced_at) from public.f9_calls_today),
    'usual', coalesce((select jsonb_object_agg(hour_int, n) from (select hour_int, round(count(*)::numeric / 4, 1) n from public.f9_calls_today
        where work_date in (d - 7, d - 14, d - 21, d - 28) and (call_type ilike 'inbound' or (call_type ilike '3rd party%' and campaign ~* '(inbound|overflow)')) and coalesce(campaign,'') not in ('[None]','GarageCo LSA') group by 1) u), '{}'::jsonb));
end $$;
revoke all on function public._whos_on_ok(), public.whos_on_board(date) from public, anon;
grant execute on function public._whos_on_ok(), public.whos_on_board(date) to authenticated, service_role;

-- Every minute, 7 AM-10 PM ET, once a Five9 connection labeled "... status" exists (its own login). Keeps the day's history complete.
select cron.schedule('five9-status', '* * * * *', $c$
  select net.http_post(url := 'https://dqvuviyqrcrgapmxkoyx.supabase.co/functions/v1/five9-status', body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','x-callqa-secret',(select value from public.integration_secrets where key='callqa_webhook_secret')), timeout_milliseconds := 40000)
  where extract(hour from now() at time zone 'America/New_York') between 7 and 21 and exists (select 1 from public.integrations where provider = 'five9' and label ilike '%status%')$c$);
