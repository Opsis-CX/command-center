-- ============================================================
-- HOLD-RECONNECT JOIN: one customer conversation split into two call records (2026-12-18, issue #149)
-- Asked by Sarah VanEpps for Paige Dillon (Genson Overhead Door); investigated by Turri; approved by Corinne Kerper.
-- Safe to run more than once. NOT YET APPLIED — must be run against the database.
--
-- The problem: when Paige puts a caller on hold on Genson's landline (to walk over to the scheduler), the phone
-- system ends the call and starts a new one when she picks back up. We get:
--   1. a short inbound "stub" call (8–180 sec) that ends up with status 'error', then
--   2. a second call from/to the same number a minute or two later, where the booking usually happens.
-- The stub counts as the customer's first contact, so the booking on part 2 isn't credited as a first-call booking.
--
-- The fix (data only — the scorer and the reports are not changed):
--   * public.qa_hold_join_run() finds stub calls and the call that continues them:
--       - stub: inbound, status 'error', 180 sec or shorter, brand Genson Overhead Door (any CSR — covers Paige and
--         anyone else on that landline);
--       - continuation: the very next call (inbound or outbound) with the same 10-digit customer number, same
--         client and brand, starting within 5 minutes after the stub ended, and the same CSR when both CSR names
--         are known.
--   * For each pair it takes the stub out of the counts (status 'out_of_scope', like other calls we don't score)
--     and writes a plain-language note on it. The continuation keeps its score and its booking, and is now the
--     customer's first call — so its booking counts as a first-call booking.
--   * Every join is logged in public.qa_hold_joins with the stub's old status, so it can be undone
--     (public.qa_hold_join_undo).
--   * A daily job joins the last 3 days going forward.
--
-- HOW TO DEPLOY
--   1. Run this file.
--   2. Preview the history (nothing is changed):   select * from public.qa_hold_join_run(p_since => '2020-01-01');
--   3. When the preview looks right, apply it:     select * from public.qa_hold_join_run(p_since => '2020-01-01', p_apply => true);
--   To undo one join: select public.qa_hold_join_undo('<stub call id>');   To undo all: select public.qa_hold_join_undo(null);
-- ============================================================

create table if not exists public.qa_hold_joins (
  stub_call_id   uuid primary key,
  cont_call_id   uuid not null,
  client_id      uuid,
  brand          text,
  agent_name     text,
  customer_10    text,
  stub_started_at timestamptz,
  cont_started_at timestamptz,
  gap_sec        integer,
  stub_old_status text,
  stub_old_error  text,
  joined_at      timestamptz not null default now()
);
create index if not exists qa_hold_joins_cont_idx on public.qa_hold_joins (cont_call_id);
alter table public.qa_hold_joins enable row level security;  -- service role / SQL editor only

-- Last 10 digits of a phone number ('' when there aren't 10).
create or replace function public.qa_phone10(p text) returns text
language sql immutable as $$
  select case when length(d) >= 10 then right(d, 10) else '' end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;

-- Finds (and with p_apply => true, joins) hold-split pairs. Returns one row per pair found.
create or replace function public.qa_hold_join_run(
  p_since       date    default (current_date - 3),
  p_apply       boolean default false,
  p_brands      text[]  default array['Genson Overhead Door'],
  p_window_sec  integer default 300,
  p_max_stub_sec integer default 180
) returns table (stub_call_id uuid, cont_call_id uuid, brand text, agent_name text, customer_10 text,
                 stub_started_at timestamptz, stub_secs integer, cont_started_at timestamptz, cont_direction text, gap_sec integer)
language plpgsql security definer set search_path to 'public' as $$
#variable_conflict use_column
begin
  create temporary table if not exists _qa_hold_pairs on commit drop as
    select null::uuid s_id, null::uuid c_id, null::uuid client_id, null::text brand, null::text agent_name, null::text c10,
           null::timestamptz s_at, null::integer s_secs, null::timestamptz c_at, null::text c_dir, null::integer gap,
           null::text s_status, null::text s_error
    with no data;
  truncate _qa_hold_pairs;

  insert into _qa_hold_pairs
  select s.id, c.id, s.client_id, s.brand, coalesce(s.agent_name, c.agent_name), public.qa_phone10(s.customer_number),
         s.call_started_at, s.duration_seconds, c.call_started_at, c.direction,
         greatest(0, extract(epoch from c.call_started_at - (s.call_started_at + make_interval(secs => coalesce(s.duration_seconds, 0))))::int),
         s.status, s.error
  from public.ai_qa_calls s
  cross join lateral (
    select n.* from public.ai_qa_calls n
    where n.id <> s.id
      and n.client_id is not distinct from s.client_id
      and n.brand = s.brand
      and public.qa_phone10(n.customer_number) = public.qa_phone10(s.customer_number)
      and n.call_started_at > s.call_started_at
      and n.call_started_at <= s.call_started_at + make_interval(secs => coalesce(s.duration_seconds, 0) + p_window_sec)
      and (n.agent_name is null or s.agent_name is null or lower(btrim(n.agent_name)) = lower(btrim(s.agent_name)))
      and coalesce(n.status, '') not in ('out_of_scope')
      and not exists (select 1 from public.qa_hold_joins j where j.stub_call_id = n.id)
    order by n.call_started_at
    limit 1
  ) c
  where s.brand = any(p_brands)
    and s.call_started_at >= p_since
    and s.status = 'error'
    and lower(coalesce(s.direction, '')) like 'inbound%'
    and coalesce(s.duration_seconds, 0) <= p_max_stub_sec
    and public.qa_phone10(s.customer_number) <> ''
    and not exists (select 1 from public.qa_hold_joins j where j.stub_call_id = s.id);

  if p_apply then
    insert into public.qa_hold_joins (stub_call_id, cont_call_id, client_id, brand, agent_name, customer_10,
                                      stub_started_at, cont_started_at, gap_sec, stub_old_status, stub_old_error)
    select s_id, c_id, client_id, brand, agent_name, c10, s_at, c_at, gap, s_status, s_error from _qa_hold_pairs
    on conflict on constraint qa_hold_joins_pkey do nothing;

    update public.ai_qa_calls a
       set status = 'out_of_scope',
           error  = 'Joined to the next call: the line dropped when the customer was put on hold, so this is part of the same conversation (' || p.c_id || ').',
           raw    = coalesce(a.raw, '{}'::jsonb) || jsonb_build_object('hold_joined_to', p.c_id),
           updated_at = now()
      from _qa_hold_pairs p where a.id = p.s_id;

    update public.ai_qa_calls a
       set raw = coalesce(a.raw, '{}'::jsonb) || jsonb_build_object('hold_continues', p.s_id, 'hold_started_at', p.s_at),
           updated_at = now()
      from _qa_hold_pairs p where a.id = p.c_id;
  end if;

  return query select s_id, c_id, _qa_hold_pairs.brand, _qa_hold_pairs.agent_name, c10, s_at, s_secs, c_at, c_dir, gap
               from _qa_hold_pairs order by s_at;
end $$;

-- Undo one join (pass the stub call id) or every join (pass null). Returns how many were undone.
create or replace function public.qa_hold_join_undo(p_stub uuid) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  update public.ai_qa_calls a
     set status = j.stub_old_status, error = j.stub_old_error, raw = nullif(coalesce(a.raw, '{}'::jsonb) - 'hold_joined_to', '{}'::jsonb), updated_at = now()
    from public.qa_hold_joins j where a.id = j.stub_call_id and (p_stub is null or j.stub_call_id = p_stub);
  update public.ai_qa_calls a
     set raw = nullif(coalesce(a.raw, '{}'::jsonb) - 'hold_continues' - 'hold_started_at', '{}'::jsonb), updated_at = now()
    from public.qa_hold_joins j where a.id = j.cont_call_id and (p_stub is null or j.stub_call_id = p_stub);
  delete from public.qa_hold_joins j where p_stub is null or j.stub_call_id = p_stub;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.qa_hold_join_run(date, boolean, text[], integer, integer) from public, anon, authenticated;
revoke all on function public.qa_hold_join_undo(uuid) from public, anon, authenticated;

-- Going forward: every morning, join the last 3 days for Genson.
select cron.unschedule('qa-hold-join') where exists (select 1 from cron.job where jobname = 'qa-hold-join');
select cron.schedule('qa-hold-join', '15 10 * * *', $cron$ select count(*) from public.qa_hold_join_run(p_since => current_date - 3, p_apply => true) $cron$);
