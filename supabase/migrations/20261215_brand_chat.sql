-- Web chat for client brands (Becky 12/14) — applied live as migrations brand_chat + brand_chat_state.
create table if not exists public.brand_chat_sites (
  key text primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  brand text not null, location text,
  display_name text not null,
  color text not null default '#14302A',
  origins text[] not null default '{}',
  greeting text,
  phone text,
  booking_on boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.brand_chat_sites enable row level security;
alter table public.web_conversations add column if not exists site_key text;
alter table public.web_conversations add column if not exists client_id uuid;
alter table public.web_conversations add column if not exists brand text;
alter table public.web_conversations add column if not exists location text;
alter table public.web_conversations add column if not exists visitor_zip text;
alter table public.web_conversations add column if not exists visitor_address text;
alter table public.web_conversations add column if not exists booked_appt_id uuid;
alter table public.web_conversations add column if not exists ai_state jsonb;
create index if not exists web_conversations_site on public.web_conversations(site_key, created_at desc);
-- first site: cheney-salina (Cheney Door · Salina), booking on; test page /chat/cheney-salina-test.html
