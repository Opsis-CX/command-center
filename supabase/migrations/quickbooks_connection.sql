-- 1/1/27 (Becky): Command Center's own QuickBooks Online sign-in, used by edge function qbo-connect.
-- Two new tables that only the server can read. Nothing existing is changed.
create table if not exists public.qbo_connection (
  id boolean primary key default true check (id),
  realm_id text not null, company_name text,
  access_token text not null, refresh_token text not null,
  access_expires_at timestamptz not null, refresh_expires_at timestamptz,
  connected_by uuid references public.profiles(id) on delete set null, connected_at timestamptz not null default now(),
  last_ok_at timestamptz, last_error text, updated_at timestamptz not null default now()
);
create table if not exists public.qbo_oauth_states (
  nonce text primary key, profile_id uuid not null references public.profiles(id) on delete cascade, created_at timestamptz not null default now()
);
alter table public.qbo_connection enable row level security;
alter table public.qbo_oauth_states enable row level security;
revoke all on public.qbo_connection, public.qbo_oauth_states from public, anon, authenticated;
grant select, insert, update, delete on public.qbo_connection, public.qbo_oauth_states to service_role;
