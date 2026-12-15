-- Extensions for everyone who isn't a CSR (GMs, sales, technicians, billing, office) — Becky 12/14.
-- Each person gets an extension: status (Available / Busy / Off), where calls ring (computer, cell, both),
-- groups that ring whoever is Available, voicemail, and "Call customer" from their cell or computer with the
-- brand's caller ID. CSRs transfer to people or groups from the call panel (csr_cx_directory).
-- Tables are reached only through the security-definer RPCs below (RLS on, no policies) and the edge functions.

create table if not exists public.cx_extensions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  brand text, location text,
  name text not null, role_title text,
  ext text not null,
  email text, profile_id uuid references public.profiles(id) on delete set null,
  cell text, direct_number text,
  ring_on text not null default 'both' check (ring_on in ('web', 'cell', 'both')),
  status text not null default 'available' check (status in ('available', 'busy', 'off')),
  active boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (client_id, ext)
);
create index if not exists cx_extensions_profile on public.cx_extensions(profile_id);
create index if not exists cx_extensions_scope on public.cx_extensions(client_id, brand, location);

create table if not exists public.cx_ext_groups (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  brand text, location text, name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (client_id, name)
);
create table if not exists public.cx_ext_group_members (
  group_id uuid not null references public.cx_ext_groups(id) on delete cascade,
  ext_id uuid not null references public.cx_extensions(id) on delete cascade,
  primary key (group_id, ext_id)
);
create table if not exists public.cx_ext_voicemails (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null, ext_id uuid references public.cx_extensions(id) on delete cascade,
  group_id uuid references public.cx_ext_groups(id) on delete cascade,
  interaction_id uuid, from_number text, caller_name text,
  recording_url text, recording_sid text, secs int, transcript text,
  heard_at timestamptz, created_at timestamptz not null default now()
);
create index if not exists cx_ext_vm_ext on public.cx_ext_voicemails(ext_id, created_at desc);
create table if not exists public.cx_ext_calls (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null, ext_id uuid not null references public.cx_extensions(id) on delete cascade,
  direction text not null default 'out', via text, to_number text, from_number text,
  call_sid text, status text not null default 'starting', secs int,
  recording_url text, recording_sid text,
  created_at timestamptz not null default now(), ended_at timestamptz
);
create index if not exists cx_ext_calls_ext on public.cx_ext_calls(ext_id, created_at desc);

alter table public.cx_extensions enable row level security;
alter table public.cx_ext_groups enable row level security;
alter table public.cx_ext_group_members enable row level security;
alter table public.cx_ext_voicemails enable row level security;
alter table public.cx_ext_calls enable row level security;

alter table public.cx_participants add column if not exists ext_id uuid;
alter table public.cx_participants add column if not exists ring_set uuid;
create index if not exists cx_participants_ring_set on public.cx_participants(ring_set) where ring_set is not null;
create index if not exists cx_participants_ext_live on public.cx_participants(ext_id) where left_at is null;

-- On a call right now? (a transfer leg that joined, or a "Call customer" bridge in progress)
create or replace function public.cx_ext_on_call(p_ext uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from cx_participants where ext_id = p_ext and left_at is null and joined_at is not null)
      or exists (select 1 from cx_ext_calls where ext_id = p_ext and status in ('ringing_me', 'connected') and created_at > now() - interval '4 hours')
      or exists (select 1 from cx_extensions e join cx_participants p on p.profile_id = e.profile_id
                  where e.id = p_ext and p.left_at is null and p.joined_at is not null and p.created_at > now() - interval '4 hours');
$$;

-- What CSRs see: available | on_call | busy | off
create or replace function public.cx_ext_state(e public.cx_extensions) returns text
language sql stable security definer set search_path to 'public' as $$
  select case when not e.active then 'off' when e.status = 'off' then 'off' when public.cx_ext_on_call(e.id) then 'on_call'
              when e.status = 'busy' then 'busy' else 'available' end;
$$;

create or replace function public._cx_ext_json(e public.cx_extensions) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('id', e.id, 'name', e.name, 'role', e.role_title, 'ext', e.ext, 'brand', e.brand, 'location', e.location,
    'state', public.cx_ext_state(e), 'status', e.status, 'ring_on', e.ring_on,
    'has_cell', e.cell is not null, 'has_login', e.profile_id is not null,
    'rings', case when e.profile_id is null or e.ring_on = 'cell' then 'cell' when e.ring_on = 'web' or e.cell is null then 'computer' else 'both' end);
$$;

-- ===== The extension's own view (works for CSR-fenced logins: csr_ prefix) =====
create or replace function public.csr_ext_me() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare e cx_extensions%rowtype;
begin
  select * into e from cx_extensions where profile_id = auth.uid() and active order by updated_at desc limit 1;
  if e.id is null then return null; end if;
  return public._cx_ext_json(e) || jsonb_build_object(
    'cell', e.cell, 'direct_number', e.direct_number,
    'groups', coalesce((select jsonb_agg(g.name order by g.name) from cx_ext_group_members m join cx_ext_groups g on g.id = m.group_id where m.ext_id = e.id and g.active), '[]'),
    'voicemails', coalesce((select jsonb_agg(x order by x->>'at' desc) from (
        select jsonb_build_object('id', v.id, 'at', v.created_at, 'from', v.from_number, 'name', v.caller_name, 'secs', v.secs, 'text', v.transcript,
               'heard', v.heard_at is not null, 'group', g.name) x
          from cx_ext_voicemails v left join cx_ext_groups g on g.id = v.group_id
         where v.ext_id = e.id or v.group_id in (select group_id from cx_ext_group_members where ext_id = e.id)
         order by v.created_at desc limit 30) z), '[]'),
    'calls', coalesce((select jsonb_agg(x order by x->>'at' desc) from (
        (select jsonb_build_object('at', c.created_at, 'dir', c.direction, 'to', c.to_number, 'via', c.via, 'status', c.status, 'secs', c.secs) x
          from cx_ext_calls c where c.ext_id = e.id order by c.created_at desc limit 20)
        union all
        (select jsonb_build_object('at', p.created_at, 'dir', 'transfer', 'to', coalesce(i.customer_name, i.customer_phone), 'status', p.status,
               'secs', case when p.joined_at is not null then extract(epoch from coalesce(p.left_at, now()) - p.joined_at)::int end,
               'from', (select ap.full_name from profiles ap where ap.id = i.agent_id), 'summary', left(i.summary, 140)) x
          from cx_participants p join cx_interactions i on i.id = p.interaction_id
         where p.ext_id = e.id order by p.created_at desc limit 20)) z), '[]'));
end $$;

create or replace function public.csr_ext_set(p_status text default null, p_ring_on text default null, p_cell text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare e cx_extensions%rowtype; d text := regexp_replace(coalesce(p_cell, ''), '\D', '', 'g');
begin
  select * into e from cx_extensions where profile_id = auth.uid() and active order by updated_at desc limit 1;
  if e.id is null then raise exception 'You don''t have an extension yet. Ask your admin.'; end if;
  if p_status is not null and p_status not in ('available', 'busy', 'off') then raise exception 'Pick Available, Busy or Off.'; end if;
  if p_ring_on is not null and p_ring_on not in ('web', 'cell', 'both') then raise exception 'Pick where calls ring.'; end if;
  if p_cell is not null and d <> '' then
    if length(d) = 11 and left(d, 1) = '1' then d := substr(d, 2); end if;
    if length(d) <> 10 then raise exception 'Enter a 10-digit cell number.'; end if;
  end if;
  if coalesce(p_ring_on, e.ring_on) in ('cell', 'both') and coalesce(case when p_cell is not null then nullif(d, '') end, e.cell) is null then
    raise exception 'Add your cell number first.'; end if;
  update cx_extensions set status = coalesce(p_status, status), ring_on = coalesce(p_ring_on, ring_on),
         cell = case when p_cell is null then cell when d = '' then null else '+1' || d end, updated_at = now()
   where id = e.id;
  return public.csr_ext_me();
end $$;

create or replace function public.csr_ext_vm_heard(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  update cx_ext_voicemails v set heard_at = coalesce(heard_at, now())
   where v.id = p_id and exists (select 1 from cx_extensions e where e.profile_id = auth.uid() and (e.id = v.ext_id
            or v.group_id in (select group_id from cx_ext_group_members where ext_id = e.id)));
end $$;

-- Coworkers + groups for an extension user ("Call someone") — same client, any active.
create or replace function public.csr_ext_directory() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare e cx_extensions%rowtype;
begin
  select * into e from cx_extensions where profile_id = auth.uid() and active limit 1;
  if e.id is null then return '{"people":[],"groups":[]}'::jsonb; end if;
  return jsonb_build_object(
    'people', coalesce((select jsonb_agg(public._cx_ext_json(x) order by (x.location is not distinct from e.location) desc, x.name)
                          from cx_extensions x where x.client_id = e.client_id and x.active and x.id <> e.id and (x.brand is not distinct from e.brand)), '[]'),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'location', g.location) order by g.name)
                          from cx_ext_groups g where g.client_id = e.client_id and g.active and (g.brand is not distinct from e.brand)), '[]'));
end $$;

-- ===== Admin: list / save / import / remove =====
create or replace function public.cx_ext_admin_list(p_client uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public._fence_need(p_client);
  if not (coalesce(public.is_staff(), false) or public.qa_team_can_manage(p_client)) then raise exception 'Only account admins can see this.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'people', coalesce((select jsonb_agg(public._cx_ext_json(e) || jsonb_build_object('email', e.email, 'cell', e.cell, 'direct_number', e.direct_number, 'active', e.active,
         'groups', coalesce((select jsonb_agg(g.name order by g.name) from cx_ext_group_members m join cx_ext_groups g on g.id = m.group_id where m.ext_id = e.id), '[]'))
         order by e.brand, e.location, e.name) from cx_extensions e where e.client_id = p_client), '[]'),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'brand', g.brand, 'location', g.location, 'active', g.active,
         'members', (select count(*) from cx_ext_group_members m where m.group_id = g.id)) order by g.brand, g.name) from cx_ext_groups g where g.client_id = p_client), '[]'));
end $$;

-- Rows: [{name, role, ext, brand, location, email, cell, direct_number, ring_on, groups:"A; B", active}] — matched on ext.
create or replace function public.cx_ext_import(p_client uuid, p_rows jsonb, p_replace_groups boolean default true) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare r jsonb; v_ext text; v_id uuid; v_cell text; v_dn text; v_email text; v_pid uuid; n_new int := 0; n_upd int := 0; errs jsonb := '[]'; gname text; gid uuid; ln int := 0;
  cleanph text;
begin
  perform public._fence_need(p_client);
  if not (coalesce(public.is_staff(), false) or public.qa_team_can_manage(p_client)) then raise exception 'Only account admins can change this.' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Nothing to import.'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'Import up to 2,000 people at a time.'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    ln := ln + 1; v_pid := null; v_id := null;
    v_ext := nullif(btrim(r->>'ext'), '');
    if v_ext is null or nullif(btrim(r->>'name'), '') is null then errs := errs || jsonb_build_object('row', ln, 'error', 'Needs a name and an extension'); continue; end if;
    cleanph := regexp_replace(coalesce(r->>'cell', ''), '\D', '', 'g'); if length(cleanph) = 11 and left(cleanph, 1) = '1' then cleanph := substr(cleanph, 2); end if;
    v_cell := case when length(cleanph) = 10 then '+1' || cleanph end;
    if cleanph <> '' and v_cell is null then errs := errs || jsonb_build_object('row', ln, 'error', 'Cell isn''t a 10-digit number'); end if;
    cleanph := regexp_replace(coalesce(r->>'direct_number', ''), '\D', '', 'g'); if length(cleanph) = 11 and left(cleanph, 1) = '1' then cleanph := substr(cleanph, 2); end if;
    v_dn := case when length(cleanph) = 10 then '+1' || cleanph end;
    v_email := nullif(lower(btrim(r->>'email')), '');
    select id into v_pid from profiles where v_email is not null and lower(email) = v_email and client_id is not distinct from p_client limit 1;
    select id into v_id from cx_extensions where client_id = p_client and ext = v_ext;
    if v_id is null then
      insert into cx_extensions (client_id, brand, location, name, role_title, ext, email, profile_id, cell, direct_number, ring_on, active)
      values (p_client, nullif(btrim(r->>'brand'), ''), nullif(btrim(r->>'location'), ''), btrim(r->>'name'), nullif(btrim(r->>'role'), ''), v_ext, v_email, v_pid, v_cell, v_dn,
              case when lower(r->>'ring_on') in ('web', 'cell', 'both') then lower(r->>'ring_on') when v_pid is null then 'cell' else 'both' end,
              coalesce((r->>'active')::boolean, true))
      returning id into v_id; n_new := n_new + 1;
    else
      update cx_extensions set brand = coalesce(nullif(btrim(r->>'brand'), ''), brand), location = coalesce(nullif(btrim(r->>'location'), ''), location),
        name = btrim(r->>'name'), role_title = coalesce(nullif(btrim(r->>'role'), ''), role_title), email = coalesce(v_email, email),
        profile_id = coalesce(v_pid, profile_id), cell = coalesce(v_cell, cell), direct_number = coalesce(v_dn, direct_number),
        ring_on = case when lower(r->>'ring_on') in ('web', 'cell', 'both') then lower(r->>'ring_on') else ring_on end,
        active = coalesce((r->>'active')::boolean, active), updated_at = now()
       where id = v_id; n_upd := n_upd + 1;
    end if;
    if r ? 'groups' then
      if p_replace_groups then delete from cx_ext_group_members where ext_id = v_id; end if;
      for gname in select btrim(x) from regexp_split_to_table(coalesce(r->>'groups', ''), '[;|]') x where btrim(x) <> '' loop
        insert into cx_ext_groups (client_id, brand, location, name) values (p_client, nullif(btrim(r->>'brand'), ''), nullif(btrim(r->>'location'), ''), gname)
          on conflict (client_id, name) do update set active = true returning id into gid;
        insert into cx_ext_group_members values (gid, v_id) on conflict do nothing;
      end loop;
    end if;
  end loop;
  return jsonb_build_object('added', n_new, 'updated', n_upd, 'errors', errs);
end $$;

create or replace function public.cx_ext_remove(p_client uuid, p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform public._fence_need(p_client);
  if not (coalesce(public.is_staff(), false) or public.qa_team_can_manage(p_client)) then raise exception 'Only account admins can change this.' using errcode = '42501'; end if;
  update cx_extensions set active = false, updated_at = now() where id = p_id and client_id = p_client;
end $$;

-- ===== CSR transfer list: add extensions + groups to the existing directory =====
do $do$
declare d text := pg_get_functiondef('public.csr_cx_directory(uuid)'::regprocedure); n text;
begin
  insert into qa_fn_backup(name, saved_at, def) values ('csr_cx_directory_20261215', now(), d);
  n := replace(d, $q$    'numbers', coalesce(l.cx->'transfer_numbers', '[]'::jsonb)$q$,
$q$    'extensions', coalesce((select jsonb_agg(public._cx_ext_json(e) order by (e.location is not distinct from coalesce(i.location, l.location)) desc,
        case public.cx_ext_state(e) when 'available' then 0 when 'busy' then 1 when 'on_call' then 2 else 3 end, e.name)
      from cx_extensions e where e.active and e.client_id is not distinct from i.client_id), '[]'::jsonb),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'brand', g.brand, 'location', g.location,
        'members', (select count(*) from cx_ext_group_members m join cx_extensions e on e.id = m.ext_id where m.group_id = g.id and e.active),
        'available', (select count(*) from cx_ext_group_members m join cx_extensions e on e.id = m.ext_id where m.group_id = g.id and public.cx_ext_state(e) = 'available'))
        order by (g.location is not distinct from coalesce(i.location, l.location)) desc, g.name)
      from cx_ext_groups g where g.active and g.client_id is not distinct from i.client_id), '[]'::jsonb),
    'here', jsonb_build_object('brand', coalesce(i.brand, l.brand), 'location', coalesce(i.location, l.location)),
    'numbers', coalesce(l.cx->'transfer_numbers', '[]'::jsonb)$q$);
  if n = d then raise exception 'csr_cx_directory patch did not apply'; end if;
  execute n;
end $do$;

revoke all on function public.csr_ext_me(), public.csr_ext_set(text, text, text), public.csr_ext_vm_heard(uuid), public.csr_ext_directory(),
  public.cx_ext_admin_list(uuid), public.cx_ext_import(uuid, jsonb, boolean), public.cx_ext_remove(uuid, uuid) from public, anon;
grant execute on function public.csr_ext_me(), public.csr_ext_set(text, text, text), public.csr_ext_vm_heard(uuid), public.csr_ext_directory(),
  public.cx_ext_admin_list(uuid), public.cx_ext_import(uuid, jsonb, boolean), public.cx_ext_remove(uuid, uuid) to authenticated;
revoke all on function public.cx_ext_on_call(uuid), public.cx_ext_state(public.cx_extensions), public._cx_ext_json(public.cx_extensions) from public, anon;
grant execute on function public.cx_ext_on_call(uuid), public.cx_ext_state(public.cx_extensions), public._cx_ext_json(public.cx_extensions) to authenticated, service_role;

-- First leg of an extension/group ring set to answer wins (race-safe). Called by cx-ext-voice.
create or replace function public.cx_ext_claim(p_id uuid) returns boolean
language plpgsql security definer set search_path to 'public' as $$
declare s uuid;
begin
  select ring_set into s from cx_participants where id = p_id and left_at is null for update;
  if s is null then return false; end if;
  perform pg_advisory_xact_lock(hashtext(s::text));
  if exists (select 1 from cx_participants where ring_set = s and id <> p_id and (status = 'won' or joined_at is not null)) then return false; end if;
  update cx_participants set status = 'won' where id = p_id;
  return true;
end $$;
revoke all on function public.cx_ext_claim(uuid) from public, anon, authenticated;
grant execute on function public.cx_ext_claim(uuid) to service_role;

-- Portal logins call the admin RPCs without a client id: use the caller's own client.
create or replace function public._cx_ext_client(p_client uuid) returns uuid
language sql stable security definer set search_path to 'public' as $$
  select coalesce(p_client, (select client_id from profiles where id = auth.uid()));
$$;
-- (applied live: cx_ext_admin_list / cx_ext_import / cx_ext_remove start with p_client := _cx_ext_client(p_client))
-- (applied live: csr_cx_live participants now include ring_set; backup csr_cx_live_20261215)

-- (applied live 12/15, migration cx_ext_follows_day_login) Becky: "if you are working, log into your phone; if not, log out".
-- csr_day_start sets your extension Available; csr_day_end sets it Off (backups csr_day_start_20261215 / csr_day_end_20261215).
-- cron cx-ext-overnight-off (08:00 UTC = 3 AM ET) turns Off every extension linked to a login. New linked extensions start Off.
