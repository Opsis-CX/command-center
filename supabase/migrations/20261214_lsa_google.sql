-- 12/14/2026 (Rob #75): Google LSA message leads into the LSA Chat tracker, with replies from Command Center.
-- Edge fn lsa-google does the Google Ads API work. Nothing runs until an admin connects Google (see the
-- "Google connection" panel on the LSA tracker): developer token, manager account ID, a Google sign-in, brand ↔ account.

alter table public.lsa_leads
  add column if not exists source text not null default 'manual',
  add column if not exists google_lead_id text,
  add column if not exists google_customer_id text,
  add column if not exists google_lead_status text,
  add column if not exists google_created_at timestamptz,
  add column if not exists last_message_at timestamptz,
  add column if not exists last_message_from text,
  add column if not exists unread boolean not null default false;
create unique index if not exists lsa_leads_google_lead on public.lsa_leads(google_lead_id) where google_lead_id is not null;

-- Brand ↔ Google Ads (LSA) account. Written only by lsa-google (service role) after an admin check.
create table if not exists public.lsa_google_accounts (
  brand text primary key,
  customer_id text not null,
  account_name text,
  time_zone text,
  enabled boolean not null default true,
  last_sync_at timestamptz,
  last_error text,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table public.lsa_google_accounts enable row level security;
drop policy if exists lsa_google_accounts_read on public.lsa_google_accounts;
create policy lsa_google_accounts_read on public.lsa_google_accounts for select to authenticated using (not public.is_portal_client());

-- Every message on a Google lead, both directions.
create table if not exists public.lsa_google_messages (
  id uuid primary key default gen_random_uuid(),
  lsa_lead_id uuid not null references public.lsa_leads(id) on delete cascade,
  google_conversation_id text unique,
  channel text,
  participant text,               -- CONSUMER | ADVERTISER
  text text,
  attachments jsonb,
  at timestamptz not null,
  sent_by uuid,                   -- set when a CSR replied from Command Center
  created_at timestamptz not null default now()
);
create index if not exists lsa_google_messages_lead on public.lsa_google_messages(lsa_lead_id, at);
alter table public.lsa_google_messages enable row level security;
drop policy if exists lsa_google_messages_read on public.lsa_google_messages;
create policy lsa_google_messages_read on public.lsa_google_messages for select to authenticated using (not public.is_portal_client());

create table if not exists public.lsa_oauth_states (
  nonce text primary key,
  created_by uuid,
  return_to text,
  created_at timestamptz not null default now()
);
alter table public.lsa_oauth_states enable row level security;   -- service role only

-- Sync every 2 minutes, only once Google is connected and at least one brand is mapped.
create or replace function public.lsa_google_kick()
 returns void language plpgsql security definer set search_path to 'public'
as $$
begin
  if not exists (select 1 from integration_secrets where key = 'lsa_google_refresh_token' and coalesce(value,'') <> '') then return; end if;
  if not exists (select 1 from integration_secrets where key = 'lsa_google_developer_token' and coalesce(value,'') <> '') then return; end if;
  if not exists (select 1 from lsa_google_accounts where enabled) then return; end if;
  perform net.http_post('https://dqvuviyqrcrgapmxkoyx.supabase.co/functions/v1/lsa-google',
    jsonb_build_object('action', 'sync'), '{}'::jsonb,
    jsonb_build_object('Content-Type', 'application/json', 'x-callqa-secret', (select value from integration_secrets where key = 'callqa_webhook_secret')), 60000);
end $$;
revoke all on function public.lsa_google_kick() from public, anon, authenticated;
select cron.schedule('lsa-google-sync', '*/2 * * * *', 'select public.lsa_google_kick()');
