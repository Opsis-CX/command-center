-- ============================================================
-- AGENT NAME MAP: give calls to the right CSR when the phone system labels them with something else
-- (2026-12-18, issue #152). Asked by Sarah VanEpps; investigated by Turri; approved by Brittney Thompson.
-- Safe to run more than once. NOT YET APPLIED — must be run against the database.
--
-- The problem: Jake Tinsley (Apple Door, Waynesboro) answers 50%+ of Waynesboro's inbound calls, but the CC capture
-- report shows him with only 7 booked calls, and no call in ai_qa_calls has "Tinsley" as the CSR. His calls are most
-- likely coming in from the phone system under a different name (an extension label like "Front Desk", "Sales
-- Office", "Waynesboro", a phone number, or nothing at all), so they are credited to that label instead of him.
--
-- The fix (data only — the scorer, the phone pulls and the reports are not changed):
--   * public.qa_agent_name_map — a list of "the phone system calls them X, they are really Y" rows, per brand.
--   * A trigger on ai_qa_calls swaps the name on every new call (from any phone system / import) as it comes in, and
--     keeps the original phone-system name in raw->>'phone_agent_name' so nothing is lost.
--   * public.qa_agent_name_find() helps work out which label Jake's calls are under: for a brand it lists every CSR
--     name on its calls, how many calls each has, and how many of those transcripts have the CSR saying "Jake".
--   * public.qa_agent_name_backfill() fixes past calls (preview first, then apply); qa_agent_name_undo() reverses it.
--
-- HOW TO DEPLOY
--   1. Run this file.
--   2. Find Jake's label (nothing is changed):
--        select * from public.qa_agent_name_find('Apple Door', 'jake', '2026-11-01');
--      Look for the name whose calls mostly have "Jake" in them (column jake_calls / pct). If a label is SHARED with
--      other CSRs (e.g. "Front Desk" with only ~half the calls saying Jake), don't map the whole label — ask Apple Door
--      to give Jake his own extension/user name in the phone system instead, then map that. The same goes for
--      "(no name)" — calls with no CSR name can't be mapped; Jake needs his own user/extension in the phone system.
--   3. Add the mapping (replace 'Front Desk' with the label found in step 2):
--        insert into public.qa_agent_name_map (brand, phone_name, agent_name, note)
--        values ('Apple Door', 'Front Desk', 'Jake Tinsley', 'Waynesboro — issue #152')
--        on conflict (brand_key, phone_key) do update set agent_name = excluded.agent_name, active = true, note = excluded.note;
--      From then on new calls come in as Jake Tinsley.
--   4. Backfill — preview, then apply:
--        select * from public.qa_agent_name_backfill(p_since => '2026-11-01');
--        select * from public.qa_agent_name_backfill(p_since => '2026-11-01', p_apply => true);
--   To undo the backfill for one brand:  select public.qa_agent_name_undo('Apple Door');   (null = every brand)
-- ============================================================

create table if not exists public.qa_agent_name_map (
  id          uuid primary key default gen_random_uuid(),
  brand       text,                    -- null = any brand
  phone_name  text not null,           -- the name the phone system puts on the call (case/space-insensitive)
  agent_name  text not null,           -- the CSR the call should be credited to
  note        text,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  brand_key   text generated always as (lower(btrim(coalesce(brand, '')))) stored,
  phone_key   text generated always as (lower(btrim(phone_name))) stored,
  unique (brand_key, phone_key)
);
alter table public.qa_agent_name_map enable row level security;  -- service role / SQL editor only

-- The CSR a phone-system name maps to for a brand (a brand-specific row beats an any-brand row), or null.
create or replace function public.qa_agent_name_lookup(p_brand text, p_phone_name text) returns text
language sql stable security definer set search_path to 'public' as $$
  select m.agent_name from public.qa_agent_name_map m
  where m.active
    and m.phone_key = lower(btrim(coalesce(p_phone_name, '')))
    and (m.brand_key = '' or m.brand_key = lower(btrim(coalesce(p_brand, ''))))
  order by (m.brand_key = '') limit 1
$$;

-- Going forward: swap the name as calls come in (and if a sync rewrites the phone-system name later).
create or replace function public.qa_agent_name_map_trg() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v text;
begin
  v := public.qa_agent_name_lookup(new.brand, new.agent_name);
  if v is not null and new.agent_name is distinct from v then
    new.raw := coalesce(new.raw, '{}'::jsonb) || jsonb_build_object('phone_agent_name', new.agent_name);
    new.agent_name := v;
  end if;
  return new;
end $$;

drop trigger if exists qa_agent_name_map_trg on public.ai_qa_calls;
create trigger qa_agent_name_map_trg before insert or update of agent_name, brand on public.ai_qa_calls
  for each row execute function public.qa_agent_name_map_trg();

-- Helper to find which label a CSR's calls are under. Lists each CSR name on a brand's calls since p_since, with
-- how many of those calls have the first name (e.g. 'jake') in the transcript.
create or replace function public.qa_agent_name_find(p_brand text, p_first_name text, p_since date default (current_date - 45))
returns table (agent_name text, calls bigint, jake_calls bigint, pct numeric, first_call timestamptz, last_call timestamptz)
language sql stable security definer set search_path to 'public' as $$
  select coalesce(c.agent_name, '(no name)'),
         count(*),
         count(*) filter (where c.transcript ~* ('\m' || p_first_name || '\M')),
         round(100.0 * count(*) filter (where c.transcript ~* ('\m' || p_first_name || '\M')) / nullif(count(*) filter (where c.transcript is not null), 0), 1),
         min(c.call_started_at), max(c.call_started_at)
  from public.ai_qa_calls c
  where lower(btrim(c.brand)) = lower(btrim(p_brand)) and c.call_started_at >= p_since
  group by 1 order by 3 desc, 2 desc
$$;

-- Backfill past calls with the current map. Preview by default; p_apply => true changes them.
create or replace function public.qa_agent_name_backfill(p_since date default '2020-01-01', p_apply boolean default false)
returns table (brand text, phone_name text, agent_name text, calls bigint)
language plpgsql security definer set search_path to 'public' as $$
#variable_conflict use_column
begin
  if p_apply then
    -- The trigger does the swap (and saves the original name) when agent_name is touched.
    update public.ai_qa_calls c set agent_name = c.agent_name, updated_at = now()
    where c.call_started_at >= p_since
      and public.qa_agent_name_lookup(c.brand, c.agent_name) is distinct from c.agent_name
      and public.qa_agent_name_lookup(c.brand, c.agent_name) is not null;
  end if;
  return query
    select c.brand, c.agent_name, public.qa_agent_name_lookup(c.brand, c.agent_name), count(*)
    from public.ai_qa_calls c
    where c.call_started_at >= p_since
      and public.qa_agent_name_lookup(c.brand, c.agent_name) is not null
      and public.qa_agent_name_lookup(c.brand, c.agent_name) is distinct from c.agent_name
    group by 1, 2, 3 order by 4 desc;
end $$;

-- Undo: put the original phone-system name back (one brand, or every brand with null). Also turn off the matching
-- qa_agent_name_map rows first, or the trigger will just map them again. Returns how many calls were changed.
create or replace function public.qa_agent_name_undo(p_brand text) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  alter table public.ai_qa_calls disable trigger qa_agent_name_map_trg;
  update public.ai_qa_calls c
     set agent_name = c.raw->>'phone_agent_name', raw = nullif(c.raw - 'phone_agent_name', '{}'::jsonb), updated_at = now()
   where c.raw ? 'phone_agent_name' and (p_brand is null or lower(btrim(c.brand)) = lower(btrim(p_brand)));
  get diagnostics n = row_count;
  alter table public.ai_qa_calls enable trigger qa_agent_name_map_trg;
  return n;
end $$;

revoke all on function public.qa_agent_name_find(text, text, date) from public, anon, authenticated;
revoke all on function public.qa_agent_name_backfill(date, boolean) from public, anon, authenticated;
revoke all on function public.qa_agent_name_undo(text) from public, anon, authenticated;
