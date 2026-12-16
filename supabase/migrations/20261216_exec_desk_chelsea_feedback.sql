-- Executive Desk — Chelsea's Brazil-trip review (12/16)
--  * Project schedule entries: event type, their own time zone (8:00 PM BRT / 6:00 PM ET), flight / hotel details
--  * Edit anything: edited_at on posts, comments and chat
--  * Question posts can be marked Answered
--  * People: phone / WhatsApp
--  * Docs & files: meeting recaps added by hand (kind 'recap')
--  * New to-dos read "Not started" instead of "In progress"
--  * Calendar choices saved per person per desk (not per device), with a desk default for the executive
--  * TripIt calendar feed as its own connection (provider 'tripit', iCal URL kept server-side)

alter table public.exec_project_dates add column if not exists kind text not null default 'event';
alter table public.exec_project_dates add column if not exists tz text;
alter table public.exec_project_dates add column if not exists details jsonb not null default '{}'::jsonb;
alter table public.exec_project_dates add column if not exists updated_at timestamptz;

alter table public.exec_project_posts add column if not exists edited_at timestamptz;
alter table public.exec_project_posts add column if not exists resolved_at timestamptz;
alter table public.exec_project_posts add column if not exists resolved_by uuid references public.profiles(id) on delete set null;
alter table public.exec_project_comments add column if not exists edited_at timestamptz;
alter table public.exec_project_chat add column if not exists edited_at timestamptz;
alter table public.exec_chat_messages add column if not exists edited_at timestamptz;

alter table public.exec_project_people add column if not exists phone text;

alter table public.exec_project_files drop constraint if exists exec_project_files_kind_check;
alter table public.exec_project_files add constraint exec_project_files_kind_check check (kind in ('file','link','doc','note','recap'));
alter table public.exec_project_files add column if not exists meta jsonb not null default '{}'::jsonb;

-- "Not started" for to-dos nobody has picked up yet
create or replace function public._exec_status(p_status text) returns text language sql immutable as $$
  select case p_status when 'done' then 'Done' when 'blocked' then 'Waiting on others' when 'todo' then 'Not started' else 'In progress' end
$$;

-- per-person desk preferences (calendar layers shown, etc.)
create table if not exists public.exec_user_prefs (
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  prefs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (desk_id, user_id)
);
alter table public.exec_user_prefs enable row level security;
drop policy if exists exec_user_prefs_own on public.exec_user_prefs;
create policy exec_user_prefs_own on public.exec_user_prefs for all to authenticated
  using (user_id = auth.uid() and public._exec_ok(desk_id, false)) with check (user_id = auth.uid() and public._exec_ok(desk_id, false));

-- Legacy: start Pastor Eric on a simple calendar (EP - Work, Preaching, Trips) until he picks his own
update public.exec_desks set theme = coalesce(theme, '{}'::jsonb) || jsonb_build_object('exec_calendars', jsonb_build_array('EP - Work', 'Preaching', 'Trips'))
where subdomain = 'legacy' and not (coalesce(theme, '{}'::jsonb) ? 'exec_calendars');

-- People count on project cards includes the executive when the project is shared with him (Chelsea 12/16)
create or replace function public.exec_projects(p_desk uuid)
 returns table(id uuid, name text, description text, color text, status text, start_date date, end_date date, about text, icon text, sort integer, visible_to_exec boolean, open_tasks integer, overdue_tasks integer, people integer, posts_7d integer, chat_7d integer, files integer, next_date timestamp with time zone, last_activity timestamp with time zone)
 language plpgsql stable security definer set search_path to 'public'
as $function$
declare mgr boolean := public._exec_ok(p_desk, true);
        ex uuid := (select user_id from exec_desk_members where desk_id = p_desk and role = 'executive' limit 1);
begin
  if not public._exec_ok(p_desk, false) then raise exception 'No access to this Executive Desk' using errcode = '42501'; end if;
  return query
  select p.id, p.name, p.description, p.color, coalesce(h.status, 'active'), h.start_date, h.end_date, h.about, h.icon, coalesce(h.sort, 0),
    coalesce(h.visible_to_exec, true),
    (select count(*)::int from tasks t left join exec_task_meta m on m.task_id = t.id where t.project_id = p.id and t.deleted_at is null and t.status <> 'done' and (mgr or coalesce(m.shared, true))),
    (select count(*)::int from tasks t left join exec_task_meta m on m.task_id = t.id where t.project_id = p.id and t.deleted_at is null and t.status <> 'done' and t.due_date < current_date and (mgr or coalesce(m.shared, true))),
    (select count(*)::int from exec_project_people x where x.project_id = p.id)
      + case when coalesce(h.visible_to_exec, true) and not exists (select 1 from exec_project_people x where x.project_id = p.id and ex is not null and x.profile_id = ex) then 1 else 0 end,
    (select count(*)::int from exec_project_posts x where x.project_id = p.id and x.created_at > now() - interval '7 days'),
    (select count(*)::int from exec_project_chat x where x.project_id = p.id and x.created_at > now() - interval '7 days'),
    (select count(*)::int from exec_project_files x where x.project_id = p.id and x.kind <> 'recap'),
    (select min(x.starts_at) from exec_project_dates x where x.project_id = p.id and x.starts_at >= now() - interval '12 hours'),
    greatest(
      (select max(created_at) from exec_project_posts x where x.project_id = p.id),
      (select max(created_at) from exec_project_chat x where x.project_id = p.id),
      (select max(created_at) from exec_project_files x where x.project_id = p.id),
      (select max(created_at) from activity_log a where a.project_id = p.id))
  from projects p
  join exec_desks d on d.id = p_desk and d.client_id = p.client_id
  left join exec_project_hub h on h.project_id = p.id
  where p.deleted_at is null and (mgr or coalesce(h.visible_to_exec, true))
  order by coalesce(h.sort, 0), p.name;
end $function$;
