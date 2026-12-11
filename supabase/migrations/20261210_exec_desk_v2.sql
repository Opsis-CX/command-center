-- Executive Desk v2 (Becky + Chelsea feedback 12/10):
--  * email actions that sync with Gmail (read / answered / archived / trashed / labels / auto-expire)
--  * calendar layers (Google calendars + desk calendars like Preaching, Vacation) and Zoom links
--  * church event buckets, inbox roles, light/dark theme
alter table public.exec_emails add column if not exists is_read boolean not null default false;
alter table public.exec_emails add column if not exists answered boolean not null default false;
alter table public.exec_emails add column if not exists expires_at timestamptz;
alter table public.exec_emails add column if not exists labels text[] not null default '{}';
alter table public.exec_emails add column if not exists to_emails text;
alter table public.exec_emails add column if not exists updated_at timestamptz not null default now();
create index if not exists exec_emails_open_idx on public.exec_emails (desk_id, status, received_at desc);

alter table public.exec_cal_events add column if not exists zoom_url text;
alter table public.exec_cal_events add column if not exists source text not null default 'google';
alter table public.exec_cal_events add column if not exists layer_id uuid;
alter table public.exec_cal_events add column if not exists calendar_id text;
alter table public.exec_cal_events add column if not exists notes text;
alter table public.exec_cal_events add column if not exists created_by uuid;

create table if not exists public.exec_cal_layers (
  id uuid primary key default gen_random_uuid(),
  desk_id uuid not null references public.exec_desks(id) on delete cascade,
  name text not null,
  color text not null default '#2F5DA8',
  kind text not null default 'desk' check (kind in ('desk','google','ics')),
  ref text,                      -- google: "<connection_id>|<calendar_id>"; ics: connection id
  visible boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  unique (desk_id, kind, ref)
);
alter table public.exec_cal_layers enable row level security;
drop policy if exists exec_cal_layers_read on public.exec_cal_layers;
create policy exec_cal_layers_read on public.exec_cal_layers for select to authenticated using (public._exec_ok(desk_id, false));
drop policy if exists exec_cal_layers_write on public.exec_cal_layers;
create policy exec_cal_layers_write on public.exec_cal_layers for all to authenticated
  using (public._exec_ok(desk_id, true)) with check (public._exec_ok(desk_id, true));

alter table public.exec_events add column if not exists bucket text;
alter table public.exec_desks add column if not exists theme jsonb not null default '{}'::jsonb;
alter table public.exec_desks add column if not exists logo_light_url text;

-- The two desk calendars Becky asked for, on every desk
insert into public.exec_cal_layers (desk_id, name, color, kind, ref, sort)
select d.id, v.name, v.color, 'desk', v.ref, v.sort
from public.exec_desks d
cross join (values ('Preaching', '#8A6D2B', 'preaching', 1), ('Vacation & time off', '#2E7D5B', 'vacation', 2)) v(name, color, ref, sort)
on conflict (desk_id, kind, ref) do nothing;
