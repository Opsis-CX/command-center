-- 12/14/2026 (Rob #129): keep CallRail's tracking number and marketing source on calls CallRail forwards to our lines.
-- CallRail posts each call to edge fn callrail-hook (pre-call webhook = as the call starts; post-call also accepted).
-- We match it to the inbound call from the same customer number within a few minutes, either order.
-- No AI and no per-call cost.

create table if not exists public.callrail_calls (
  id uuid primary key default gen_random_uuid(),
  callrail_id text unique,
  company text,
  customer_e164 text,
  tracking_number text,
  business_number text,
  source text,
  campaign text,
  medium text,
  keyword text,
  landing_page text,
  started_at timestamptz,
  received_at timestamptz not null default now(),
  inbound_call_id uuid references public.inbound_calls(id) on delete set null,
  raw jsonb
);
create index if not exists callrail_calls_customer on public.callrail_calls(customer_e164, received_at desc);
alter table public.callrail_calls enable row level security;
drop policy if exists callrail_calls_read on public.callrail_calls;
create policy callrail_calls_read on public.callrail_calls for select to authenticated using (public.can_manage_dialer(auth.uid()));

alter table public.inbound_calls
  add column if not exists callrail_id text,
  add column if not exists tracking_number text,
  add column if not exists lead_source text,
  add column if not exists lead_campaign text,
  add column if not exists lead_keyword text;

-- Tie a CallRail record to the matching inbound call (same caller, started within -5 / +3 minutes).
create or replace function public.callrail_link(p_cr uuid)
 returns uuid language plpgsql security definer set search_path to 'public'
as $$
declare r callrail_calls; v uuid;
begin
  select * into r from callrail_calls where id = p_cr;
  if r.id is null or r.inbound_call_id is not null or coalesce(r.customer_e164,'') = '' then return r.inbound_call_id; end if;
  select c.id into v from inbound_calls c
   where c.from_e164 = r.customer_e164 and c.callrail_id is null
     and c.started_at between coalesce(r.started_at, r.received_at) - interval '5 minutes' and coalesce(r.started_at, r.received_at) + interval '3 minutes'
   order by abs(extract(epoch from c.started_at - coalesce(r.started_at, r.received_at))) limit 1;
  if v is null then return null; end if;
  update inbound_calls set callrail_id = r.callrail_id, tracking_number = r.tracking_number, lead_source = r.source,
         lead_campaign = r.campaign, lead_keyword = r.keyword where id = v;
  update callrail_calls set inbound_call_id = v where id = r.id;
  return v;
end $$;
revoke all on function public.callrail_link(uuid) from public, anon, authenticated;

-- A call that arrives after CallRail's webhook picks up the waiting record.
create or replace function public.inbound_calls_callrail_trg()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare r uuid;
begin
  if new.from_e164 is null then return new; end if;
  select id into r from callrail_calls
   where customer_e164 = new.from_e164 and inbound_call_id is null
     and received_at between new.started_at - interval '5 minutes' and new.started_at + interval '3 minutes'
   order by received_at desc limit 1;
  if r is not null then perform public.callrail_link(r); end if;
  return new;
exception when others then return new;
end $$;
drop trigger if exists inbound_calls_callrail on public.inbound_calls;
create trigger inbound_calls_callrail after insert on public.inbound_calls for each row execute function public.inbound_calls_callrail_trg();

-- Source on the CSR's call screen.
do $$
declare v text;
begin
  v := pg_get_functiondef('public.inbound_call_context'::regproc);
  insert into public.qa_fn_backup(name, saved_at, def) values ('inbound_call_context_20261214', now(), v);
  v := replace(v, '''history'', hist);', '''lead_source'', c.lead_source, ''tracking_number'', c.tracking_number, ''lead_campaign'', c.lead_campaign, ''lead_keyword'', c.lead_keyword,
    ''history'', hist);');
  if v not like '%lead_source%' then raise exception 'inbound_call_context patch did not apply'; end if;
  execute v;
end $$;

-- Source for a list of calls (Inbound → Calls list).
create or replace function public.inbound_call_sources(p_ids uuid[])
 returns table(id uuid, lead_source text, tracking_number text, lead_campaign text)
 language sql stable security definer set search_path to 'public'
as $$
  select c.id, c.lead_source, c.tracking_number, c.lead_campaign from inbound_calls c
   where c.id = any(p_ids) and c.lead_source is not null
     and (public.can_manage_dialer(auth.uid()) or exists (select 1 from inbound_queue_members m where m.line_id = c.line_id and m.profile_id = auth.uid()))
$$;
grant execute on function public.inbound_call_sources(uuid[]) to authenticated;

-- Calls by source for a date range (ET days).
create or replace function public.callrail_source_report(p_start date, p_end date)
 returns table(source text, calls bigint, answered bigint, missed bigint, avg_talk int)
 language sql stable security definer set search_path to 'public'
as $$
  select coalesce(c.lead_source, '(no CallRail source)'), count(*),
         count(*) filter (where c.answered_at is not null),
         count(*) filter (where c.answered_at is null),
         coalesce(round(avg(c.talk_seconds) filter (where c.answered_at is not null))::int, 0)
    from inbound_calls c
   where public.can_manage_dialer(auth.uid())
     and (c.started_at at time zone 'America/New_York')::date between p_start and p_end
   group by 1 order by 2 desc
$$;
grant execute on function public.callrail_source_report(date, date) to authenticated;

-- Webhook token (part of the URL pasted into CallRail).
insert into public.integration_secrets(key, value)
select 'callrail_hook_token', md5(random()::text || clock_timestamp()::text || random()::text)
where not exists (select 1 from public.integration_secrets where key = 'callrail_hook_token');

create or replace function public.callrail_hook_url()
 returns text language sql stable security definer set search_path to 'public'
as $$ select case when public.can_manage_dialer(auth.uid()) then
  'https://dqvuviyqrcrgapmxkoyx.supabase.co/functions/v1/callrail-hook?k=' || (select value from integration_secrets where key = 'callrail_hook_token') end $$;
grant execute on function public.callrail_hook_url() to authenticated;

grant execute on function public.callrail_link(uuid) to service_role;
