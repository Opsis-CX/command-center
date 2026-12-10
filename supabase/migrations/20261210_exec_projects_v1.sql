-- ============================================================
-- EXECUTIVE DESK · PROJECT HUBS (Becky 12/10) — Basecamp-style: everything for a project in one place.
-- A hub sits on an existing Command Center project (projects.id, the desk's client), so tasks stay one system.
-- Per hub: About + status/dates, People (logins or outside people), Message board (+comments), To-dos (tasks),
-- Schedule, Chat, Docs & files (+notes), and Links to Planning Center events, Ticket Tailor events, trips,
-- calendar events and meetings. Access = the desk (_exec_ok); assistants manage, everyone on the desk takes part.
-- ============================================================

create table if not exists public.exec_project_hub (
  project_id uuid primary key references public.projects(id) on delete cascade,
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  status text not null default 'active' check (status in ('planning','active','on_hold','done')),
  start_date date, end_date date,
  about text,
  icon text,
  sort int not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.exec_project_people (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete cascade,
  name text, email text,
  role text,
  created_at timestamptz not null default now()
);
create unique index if not exists exec_project_people_uq on public.exec_project_people (project_id, coalesce(profile_id::text, lower(coalesce(email, name))));

create table if not exists public.exec_project_posts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  author_id uuid default auth.uid() references public.profiles(id) on delete set null,
  category text not null default 'update' check (category in ('announcement','update','question','idea','decision')),
  title text not null,
  body text,
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.exec_project_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.exec_project_posts(id) on delete cascade,
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  author_id uuid default auth.uid() references public.profiles(id) on delete set null,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.exec_project_dates (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  title text not null,
  starts_at timestamptz not null,
  ends_at timestamptz,
  all_day boolean not null default false,
  location text, notes text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.exec_project_chat (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  author_id uuid default auth.uid() references public.profiles(id) on delete set null,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.exec_project_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  kind text not null default 'file' check (kind in ('file','link','doc','note')),
  title text not null,
  body text, url text, storage_path text, file_type text, file_size bigint,
  folder text,
  pinned boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.exec_project_links (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  kind text not null check (kind in ('event','trip','cal_event','meeting')),
  ref_id uuid not null,
  created_at timestamptz not null default now(),
  unique (project_id, kind, ref_id)
);

create index if not exists exec_pposts_idx on public.exec_project_posts (project_id, created_at desc);
create index if not exists exec_pchat_idx on public.exec_project_chat (project_id, created_at desc);
create index if not exists exec_pfiles_idx on public.exec_project_files (project_id, created_at desc);
create index if not exists exec_pdates_idx on public.exec_project_dates (project_id, starts_at);

do $$
declare t text;
begin
  foreach t in array array['exec_project_hub','exec_project_people','exec_project_posts','exec_project_comments','exec_project_dates',
    'exec_project_chat','exec_project_files','exec_project_links'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t||'_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public._exec_ok(desk_id, false))', t||'_read', t);
  end loop;
  -- assistants manage the structure
  foreach t in array array['exec_project_hub','exec_project_people','exec_project_links'] loop
    execute format('drop policy if exists %I on public.%I', t||'_write', t);
    execute format('create policy %I on public.%I for all to authenticated using (public._exec_ok(desk_id, true)) with check (public._exec_ok(desk_id, true))', t||'_write', t);
  end loop;
  -- everyone on the desk takes part; you edit/delete your own (assistants any)
  foreach t in array array['exec_project_posts','exec_project_comments','exec_project_chat'] loop
    execute format('drop policy if exists %I on public.%I', t||'_ins', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public._exec_ok(desk_id, false) and author_id = auth.uid())', t||'_ins', t);
    execute format('drop policy if exists %I on public.%I', t||'_mod', t);
    execute format('create policy %I on public.%I for update to authenticated using (public._exec_ok(desk_id, false) and (author_id = auth.uid() or public._exec_ok(desk_id, true))) with check (public._exec_ok(desk_id, false))', t||'_mod', t);
    execute format('drop policy if exists %I on public.%I', t||'_del', t);
    execute format('create policy %I on public.%I for delete to authenticated using (author_id = auth.uid() or public._exec_ok(desk_id, true))', t||'_del', t);
  end loop;
  foreach t in array array['exec_project_dates','exec_project_files'] loop
    execute format('drop policy if exists %I on public.%I', t||'_ins', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public._exec_ok(desk_id, false))', t||'_ins', t);
    execute format('drop policy if exists %I on public.%I', t||'_mod', t);
    execute format('create policy %I on public.%I for update to authenticated using (public._exec_ok(desk_id, false)) with check (public._exec_ok(desk_id, false))', t||'_mod', t);
    execute format('drop policy if exists %I on public.%I', t||'_del', t);
    execute format('create policy %I on public.%I for delete to authenticated using (created_by = auth.uid() or public._exec_ok(desk_id, true))', t||'_del', t);
  end loop;
end $$;

-- realtime for the project chat
do $$ begin
  begin execute 'alter publication supabase_realtime add table public.exec_project_chat'; exception when others then null; end;
end $$;

-- ── Projects + tasks through the desk (so the executive and staff see them without separate task boxes) ──
create or replace function public._exec_desk_project(p_desk uuid, p_project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.projects p join public.exec_desks d on d.client_id = p.client_id
                 where p.id = p_project and d.id = p_desk and p.deleted_at is null)
$$;

create or replace function public.exec_projects(p_desk uuid)
returns table (id uuid, name text, description text, color text, status text, start_date date, end_date date, about text, icon text, sort int,
               open_tasks int, overdue_tasks int, people int, posts_7d int, chat_7d int, files int, next_date timestamptz, last_activity timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._exec_ok(p_desk, false) then raise exception 'No access to this Executive Desk' using errcode = '42501'; end if;
  return query
  select p.id, p.name, p.description, p.color, coalesce(h.status, 'active'), h.start_date, h.end_date, h.about, h.icon, coalesce(h.sort, 0),
    (select count(*)::int from tasks t where t.project_id = p.id and t.deleted_at is null and t.status <> 'done'),
    (select count(*)::int from tasks t where t.project_id = p.id and t.deleted_at is null and t.status <> 'done' and t.due_date < current_date),
    (select count(*)::int from exec_project_people x where x.project_id = p.id),
    (select count(*)::int from exec_project_posts x where x.project_id = p.id and x.created_at > now() - interval '7 days'),
    (select count(*)::int from exec_project_chat x where x.project_id = p.id and x.created_at > now() - interval '7 days'),
    (select count(*)::int from exec_project_files x where x.project_id = p.id),
    (select min(x.starts_at) from exec_project_dates x where x.project_id = p.id and x.starts_at >= now() - interval '12 hours'),
    greatest(
      (select max(created_at) from exec_project_posts x where x.project_id = p.id),
      (select max(created_at) from exec_project_chat x where x.project_id = p.id),
      (select max(created_at) from exec_project_files x where x.project_id = p.id),
      (select max(created_at) from activity_log a where a.project_id = p.id))
  from projects p
  join exec_desks d on d.id = p_desk and d.client_id = p.client_id
  left join exec_project_hub h on h.project_id = p.id
  where p.deleted_at is null
  order by coalesce(h.sort, 0), p.name;
end $$;
grant execute on function public.exec_projects(uuid) to authenticated;

create or replace function public.exec_project_create(p_desk uuid, p_name text, p_description text default null, p_color text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare c uuid; pid uuid;
begin
  if not public._exec_ok(p_desk, true) then raise exception 'Only the desk''s assistants can add projects' using errcode = '42501'; end if;
  select client_id into c from exec_desks where id = p_desk;
  if c is null then raise exception 'Link this desk to a client in Settings first'; end if;
  insert into projects (name, description, color, created_by, client_id) values (trim(p_name), p_description, coalesce(p_color, '#0089A6'), auth.uid(), c) returning id into pid;
  insert into exec_project_hub (project_id, desk_id) values (pid, p_desk);
  return pid;
end $$;
grant execute on function public.exec_project_create(uuid, text, text, text) to authenticated;

create or replace function public.exec_project_update(p_desk uuid, p_project uuid, p_name text, p_description text, p_color text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public._exec_ok(p_desk, true) or not public._exec_desk_project(p_desk, p_project) then raise exception 'No access' using errcode = '42501'; end if;
  update projects set name = coalesce(nullif(trim(p_name), ''), name), description = p_description, color = coalesce(p_color, color) where id = p_project;
end $$;
grant execute on function public.exec_project_update(uuid, uuid, text, text, text) to authenticated;

create or replace function public.exec_project_tasks(p_desk uuid, p_project uuid)
returns table (id uuid, name text, notes text, status text, priority text, due_date date, created_at timestamptz, assignees text[])
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._exec_ok(p_desk, false) or not public._exec_desk_project(p_desk, p_project) then raise exception 'No access' using errcode = '42501'; end if;
  return query
  select t.id, t.name, t.notes, t.status, t.priority, t.due_date, t.created_at,
         coalesce((select array_agg(pr.full_name order by pr.full_name) from task_assignees a join profiles pr on pr.id = a.profile_id where a.task_id = t.id), '{}')
  from tasks t
  where t.project_id = p_project and t.deleted_at is null
    and (t.status <> 'done' or t.created_at > now() - interval '30 days')
  order by (t.status = 'done'), t.due_date nulls last, t.created_at;
end $$;
grant execute on function public.exec_project_tasks(uuid, uuid) to authenticated;

create or replace function public.exec_task_add(p_desk uuid, p_project uuid, p_name text, p_due date default null, p_assignee uuid default null, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare tid uuid; c uuid;
begin
  if not public._exec_ok(p_desk, false) or not public._exec_desk_project(p_desk, p_project) then raise exception 'No access' using errcode = '42501'; end if;
  select client_id into c from projects where id = p_project;
  insert into tasks (name, notes, status, priority, due_date, project_id, client_id, created_by)
  values (trim(p_name), p_notes, 'todo', 'medium', p_due, p_project, c, auth.uid()) returning id into tid;
  if p_assignee is not null then insert into task_assignees (task_id, profile_id) values (tid, p_assignee); end if;
  return tid;
end $$;
grant execute on function public.exec_task_add(uuid, uuid, text, date, uuid, text) to authenticated;

create or replace function public.exec_task_set_status(p_desk uuid, p_task uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  select project_id into pid from tasks where id = p_task;
  if not public._exec_ok(p_desk, false) or not public._exec_desk_project(p_desk, pid) then raise exception 'No access' using errcode = '42501'; end if;
  if p_status not in ('todo','inprogress','blocked','review','done') then raise exception 'Bad status'; end if;
  update tasks set status = p_status where id = p_task;
end $$;
grant execute on function public.exec_task_set_status(uuid, uuid, text) to authenticated;

-- People picker for a desk: Opsis CX staff + the desk's members (names only).
create or replace function public.exec_people_choices(p_desk uuid)
returns table (id uuid, full_name text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._exec_ok(p_desk, false) then raise exception 'No access' using errcode = '42501'; end if;
  return query select p.id, p.full_name from profiles p
    where coalesce(p.is_active, true) and coalesce(p.is_service_account, false) = false and p.full_name not ilike 'View as%' and p.full_name not ilike '%(%test)%'
      and (p.client_id is null or p.id in (select user_id from exec_desk_members where desk_id = p_desk))
    order by p.full_name;
end $$;
grant execute on function public.exec_people_choices(uuid) to authenticated;

-- ── Files: private bucket, path = <desk_id>/<project_id>/<file> ──
insert into storage.buckets (id, name, public) values ('exec-files', 'exec-files', false) on conflict (id) do nothing;
drop policy if exists exec_files_read on storage.objects;
create policy exec_files_read on storage.objects for select to authenticated
  using (bucket_id = 'exec-files' and public._exec_ok(((storage.foldername(name))[1])::uuid, false));
drop policy if exists exec_files_write on storage.objects;
create policy exec_files_write on storage.objects for insert to authenticated
  with check (bucket_id = 'exec-files' and public._exec_ok(((storage.foldername(name))[1])::uuid, false));
drop policy if exists exec_files_delete on storage.objects;
create policy exec_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'exec-files' and (owner = auth.uid() or public._exec_ok(((storage.foldername(name))[1])::uuid, true)));

-- Hubs for the desk's existing projects
insert into public.exec_project_hub (project_id, desk_id)
select p.id, d.id from public.projects p join public.exec_desks d on d.client_id = p.client_id
where p.deleted_at is null on conflict (project_id) do nothing;
