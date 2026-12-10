-- ============================================================
-- EXECUTIVE DESK v1 (Becky 12/10) — sellable module: one desk per executive.
-- Inbox triage (Gmail), calendar, travel, receipts for Expensify, events (Planning Center / Ticket Tailor),
-- reach (social), books, decisions waiting, quote/verse of the day. Tasks, projects and meetings come from
-- the desk's client (existing tables, existing RLS). Church switch adds Planning Center + pastor pieces.
-- Access: admins, or people added to the desk (exec_desk_members). Secrets live in exec_secrets (no client access).
-- ============================================================

create table if not exists public.exec_desks (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients(id) on delete set null,
  exec_name text not null,
  title text,
  org_name text,
  timezone text not null default 'America/New_York',
  is_church boolean not null default false,
  brand_primary text default '#0089A6',
  brand_secondary text default '#13D9E8',
  logo_url text,
  day_off text,                                   -- e.g. 'Monday' (Sabbath / day off), shaded on This Week
  assistant_initials text,                        -- events starting with {XX} are the assistant's
  triage_rules jsonb not null default '{}'::jsonb, -- {vip:[], urgent_words:[], ignore:[], notes:''}
  travel_senders jsonb not null default '["aa.com","americanairlines","marriott","hertz","uber","delta","southwest","united","hilton","enterprise","tripit"]'::jsonb,
  receipt_words jsonb not null default '["receipt","your order","payment received","invoice","folio"]'::jsonb,
  news_topics text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.exec_desk_members (
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'assistant' check (role in ('executive','assistant','staff')),
  added_at timestamptz not null default now(),
  primary key (desk_id, user_id)
);

create table if not exists public.exec_connections (
  id uuid primary key default gen_random_uuid(),
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  provider text not null,          -- google, planning_center, ticket_tailor, social, meetings, expensify, kdp, basecamp, travel
  account_label text not null default '',
  status text not null default 'not_connected' check (status in ('not_connected','connected','error','awaiting')),
  config jsonb not null default '{}'::jsonb,   -- non-secret settings (inbox name, calendars, social brand id…)
  connected_at timestamptz,
  last_sync_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now(),
  unique (desk_id, provider, account_label)
);

create table if not exists public.exec_secrets (
  connection_id uuid primary key references public.exec_connections(id) on delete cascade,
  secret jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.exec_oauth_states (
  nonce text primary key,
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  user_id uuid not null,
  label text,
  created_at timestamptz not null default now()
);

create table if not exists public.exec_emails (
  id uuid primary key default gen_random_uuid(),
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  connection_id uuid references public.exec_connections(id) on delete set null,
  inbox text,
  gmail_id text,
  thread_id text,
  from_name text,
  from_email text,
  subject text,
  snippet text,
  received_at timestamptz,
  triage text not null default 'fyi' check (triage in ('urgent','decision','needs_action','fyi','low')),
  reason text,
  kind text,                      -- travel / receipt / meeting_request / speaking / other
  status text not null default 'open' check (status in ('open','done','snoozed')),
  draft_reply text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  unique (desk_id, gmail_id)
);

create table if not exists public.exec_trips (
  id uuid primary key default gen_random_uuid(),
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  title text not null,
  destination text,
  start_date date,
  end_date date,
  kind text default 'domestic' check (kind in ('domestic','international')),
  purpose text,
  brief_url text,
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.exec_trip_items (
  id uuid primary key default gen_random_uuid(),
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  trip_id uuid references public.exec_trips(id) on delete set null,
  kind text not null default 'other' check (kind in ('flight','hotel','car','ride','other')),
  vendor text,
  confirmation text,
  start_at timestamptz,
  end_at timestamptz,
  details jsonb not null default '{}'::jsonb,
  source_email_id uuid references public.exec_emails(id) on delete set null,
  gmail_id text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  unique (desk_id, gmail_id, kind)
);

create table if not exists public.exec_receipts (
  id uuid primary key default gen_random_uuid(),
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  vendor text,
  amount numeric(12,2),
  txn_date date,
  category text,
  purpose text,
  trip_id uuid references public.exec_trips(id) on delete set null,
  status text not null default 'to_upload' check (status in ('to_upload','uploaded','missing','not_needed')),
  gmail_id text,
  attachment_name text,
  attachment_id text,
  connection_id uuid references public.exec_connections(id) on delete set null,
  uploaded_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  unique (desk_id, gmail_id)
);

create table if not exists public.exec_cal_events (
  id uuid primary key default gen_random_uuid(),
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  connection_id uuid references public.exec_connections(id) on delete cascade,
  google_id text,
  calendar_name text,
  title text,
  start_at timestamptz,
  end_at timestamptz,
  all_day boolean not null default false,
  location text,
  link text,
  is_demo boolean not null default false,
  unique (desk_id, google_id)
);

create table if not exists public.exec_events (
  id uuid primary key default gen_random_uuid(),
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  source text not null default 'manual' check (source in ('planning_center','ticket_tailor','manual')),
  external_id text,
  title text not null,
  starts_at timestamptz,
  ends_at timestamptz,
  location text,
  rooms text[],
  registrations int,
  capacity int,
  tickets_sold int,
  revenue numeric(12,2),
  url text,
  is_demo boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (desk_id, source, external_id)
);

create table if not exists public.exec_metrics (
  id uuid primary key default gen_random_uuid(),
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  week_start date not null,
  channel text not null,
  followers int,
  reach int,
  engagement int,
  posts int,
  top_post text,
  top_post_url text,
  is_demo boolean not null default false,
  unique (desk_id, week_start, channel)
);

create table if not exists public.exec_books (
  id uuid primary key default gen_random_uuid(),
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  title text not null,
  month date not null,
  format text default 'All formats',
  units int,
  kenp int,
  royalties numeric(12,2),
  rating numeric(3,2),
  reviews int,
  notes text,
  is_demo boolean not null default false,
  unique (desk_id, title, month, format)
);

create table if not exists public.exec_decisions (
  id uuid primary key default gen_random_uuid(),
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  title text not null,
  detail text,
  source text default 'manual' check (source in ('email','task','meeting','manual')),
  ref_id uuid,
  due_date date,
  status text not null default 'waiting' check (status in ('waiting','decided')),
  decision text,
  decided_at timestamptz,
  is_demo boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.exec_quotes (
  id uuid primary key default gen_random_uuid(),
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  text text not null,
  author text,
  last_shown date
);

create index if not exists exec_emails_desk_idx on public.exec_emails (desk_id, status, triage, received_at desc);
create index if not exists exec_cal_desk_idx on public.exec_cal_events (desk_id, start_at);
create index if not exists exec_events_desk_idx on public.exec_events (desk_id, starts_at);
create index if not exists exec_items_desk_idx on public.exec_trip_items (desk_id, start_at);
create index if not exists exec_receipts_desk_idx on public.exec_receipts (desk_id, status, txn_date);

-- ── Access ───────────────────────────────────────────────────
create or replace function public._exec_ok(p_desk uuid, p_manage boolean default false)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    coalesce(public.is_admin_user(), false)
    or exists (select 1 from public.exec_desk_members m
               where m.desk_id = p_desk and m.user_id = auth.uid()
                 and (not p_manage or m.role = 'assistant'))
  )
$$;
grant execute on function public._exec_ok(uuid, boolean) to authenticated;

-- Desks I can open (+ connection summary) — one call for the page header.
create or replace function public.exec_my_desks()
returns table (id uuid, exec_name text, title text, org_name text, is_church boolean, client_id uuid, my_role text)
language sql stable security definer set search_path = public as $$
  select d.id, d.exec_name, d.title, d.org_name, d.is_church, d.client_id,
         case when coalesce(public.is_admin_user(), false) then 'admin' else m.role end
  from public.exec_desks d
  left join public.exec_desk_members m on m.desk_id = d.id and m.user_id = auth.uid()
  where public._exec_ok(d.id, false)
  order by d.exec_name
$$;
grant execute on function public.exec_my_desks() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['exec_desks','exec_desk_members','exec_connections','exec_secrets','exec_oauth_states','exec_emails',
    'exec_trips','exec_trip_items','exec_receipts','exec_cal_events','exec_events','exec_metrics','exec_books','exec_decisions','exec_quotes'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  -- child tables: read = desk access; write = assistant/admin
  foreach t in array array['exec_emails','exec_trips','exec_trip_items','exec_receipts','exec_cal_events','exec_events',
    'exec_metrics','exec_books','exec_decisions','exec_quotes'] loop
    execute format('drop policy if exists %I on public.%I', t||'_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public._exec_ok(desk_id, false))', t||'_read', t);
    execute format('drop policy if exists %I on public.%I', t||'_write', t);
    execute format('create policy %I on public.%I for all to authenticated using (public._exec_ok(desk_id, true)) with check (public._exec_ok(desk_id, true))', t||'_write', t);
  end loop;
end $$;

-- The executive can mark decisions and close emails themselves.
drop policy if exists exec_decisions_exec_update on public.exec_decisions;
create policy exec_decisions_exec_update on public.exec_decisions for update to authenticated
  using (public._exec_ok(desk_id, false)) with check (public._exec_ok(desk_id, false));
drop policy if exists exec_emails_exec_update on public.exec_emails;
create policy exec_emails_exec_update on public.exec_emails for update to authenticated
  using (public._exec_ok(desk_id, false)) with check (public._exec_ok(desk_id, false));

drop policy if exists exec_desks_read on public.exec_desks;
create policy exec_desks_read on public.exec_desks for select to authenticated using (public._exec_ok(id, false));
drop policy if exists exec_desks_update on public.exec_desks;
create policy exec_desks_update on public.exec_desks for update to authenticated using (public._exec_ok(id, true)) with check (public._exec_ok(id, true));
drop policy if exists exec_desks_insert on public.exec_desks;
create policy exec_desks_insert on public.exec_desks for insert to authenticated with check (coalesce(public.is_admin_user(), false));
drop policy if exists exec_desks_delete on public.exec_desks;
create policy exec_desks_delete on public.exec_desks for delete to authenticated using (coalesce(public.is_admin_user(), false));

drop policy if exists exec_members_read on public.exec_desk_members;
create policy exec_members_read on public.exec_desk_members for select to authenticated using (public._exec_ok(desk_id, false));
drop policy if exists exec_members_write on public.exec_desk_members;
create policy exec_members_write on public.exec_desk_members for all to authenticated
  using (coalesce(public.is_admin_user(), false)) with check (coalesce(public.is_admin_user(), false));

drop policy if exists exec_conn_read on public.exec_connections;
create policy exec_conn_read on public.exec_connections for select to authenticated using (public._exec_ok(desk_id, false));
drop policy if exists exec_conn_write on public.exec_connections;
create policy exec_conn_write on public.exec_connections for all to authenticated using (public._exec_ok(desk_id, true)) with check (public._exec_ok(desk_id, true));
-- exec_secrets / exec_oauth_states: RLS on, no policies → service role only (edge function exec-desk).

-- Quote / verse of the day: picks the least-recently shown one and stamps today.
create or replace function public.exec_quote_today(p_desk uuid)
returns table (text text, author text) language plpgsql security definer set search_path = public as $$
declare q record;
begin
  if not public._exec_ok(p_desk, false) then raise exception 'No access to this Executive Desk' using errcode = '42501'; end if;
  select * into q from public.exec_quotes where desk_id = p_desk and last_shown = current_date limit 1;
  if q.id is null then
    select * into q from public.exec_quotes where desk_id = p_desk order by last_shown nulls first, random() limit 1;
    if q.id is not null then update public.exec_quotes set last_shown = current_date where id = q.id; end if;
  end if;
  if q.id is null then return; end if;
  return query select q.text, q.author;
end $$;
grant execute on function public.exec_quote_today(uuid) to authenticated;

-- ── Permission boxes (Roles) ─────────────────────────────────
insert into public.perm_catalog (key, module, module_label, module_group, action, label, description, scopeable, sort, min_level, tab_path) values
 ('exec.view','exec_desk','Executive Desk','Business','view','Open the Executive Desk (desks you were added to)','Today, inbox, calendar, travel, receipts, events, reach and books for an executive',false,60,'user','/exec-desk'),
 ('exec.manage','exec_desk','Executive Desk','Business','edit','Manage Executive Desk settings and connections','Connect Gmail, Calendar, Planning Center, Ticket Tailor and more; change triage rules',false,61,'manager','/exec-desk')
on conflict (key) do nothing;
