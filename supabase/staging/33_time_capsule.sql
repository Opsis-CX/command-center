-- My 2027 team time capsule (12/29/2026). Bre's 10 questions, written as a letter and sealed until opening day.
-- Nobody but the writer, admins included, can read a letter before my_year_settings.capsule_opens_on.
alter table public.my_year_settings add column if not exists capsule_opens_on date not null default '2027-12-17';

create table if not exists public.capsule_letters (
  profile_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  answers jsonb not null default '{}' check (jsonb_typeof(answers) = 'object' and length(answers::text) <= 40000),
  photo_path text check (photo_path is null or split_part(photo_path,'/',1) = profile_id::text),
  sealed_at timestamptz,
  updated_at timestamptz not null default now()
);

create or replace function public.capsule_is_open() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select (now() at time zone 'America/New_York')::date >= capsule_opens_on from my_year_settings where id), false);
$$;
create or replace function public.capsule_photo_ok(p_path text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select my_year_on() and capsule_is_open() and exists (select 1 from capsule_letters l where l.photo_path = p_path and l.sealed_at is not null);
$$;
create or replace function public.capsule_info() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when my_year_on() then jsonb_build_object('opens_on', s.capsule_opens_on, 'open', capsule_is_open(),
    'sealed', (select count(*) from capsule_letters where sealed_at is not null)) end
  from my_year_settings s where s.id;
$$;
create or replace function public.capsule_open_letters() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when my_year_on() and capsule_is_open() then coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'answers', l.answers, 'photo_path', l.photo_path, 'sealed_at', l.sealed_at) order by p.full_name)
    from capsule_letters l join profiles p on p.id = l.profile_id where l.sealed_at is not null), '[]'::jsonb)
  else '[]'::jsonb end;
$$;
revoke all on function public.capsule_is_open(), public.capsule_photo_ok(text), public.capsule_info(), public.capsule_open_letters() from public, anon;
grant execute on function public.capsule_is_open(), public.capsule_photo_ok(text), public.capsule_info(), public.capsule_open_letters() to authenticated;

alter table public.capsule_letters enable row level security;
revoke all on public.capsule_letters from anon;
drop policy if exists capsule_read on public.capsule_letters;
drop policy if exists capsule_add on public.capsule_letters;
drop policy if exists capsule_edit on public.capsule_letters;
create policy capsule_read on public.capsule_letters for select to authenticated using (profile_id = (select auth.uid()));
-- Letters can't be changed once the capsule is open.
create policy capsule_add on public.capsule_letters for insert to authenticated with check (profile_id = (select auth.uid()) and (select public.my_year_on()) and not (select public.capsule_is_open()));
create policy capsule_edit on public.capsule_letters for update to authenticated using (profile_id = (select auth.uid()) and not (select public.capsule_is_open())) with check (profile_id = (select auth.uid()) and (select public.my_year_on()));

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('time-capsule','time-capsule',false,5242880,array['image/jpeg']) on conflict (id) do nothing;
drop policy if exists time_capsule_read on storage.objects;
drop policy if exists time_capsule_add on storage.objects;
drop policy if exists time_capsule_remove on storage.objects;
create policy time_capsule_read on storage.objects for select to authenticated using (bucket_id = 'time-capsule' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.capsule_photo_ok(name)));
create policy time_capsule_add on storage.objects for insert to authenticated with check (bucket_id = 'time-capsule' and (storage.foldername(name))[1] = (select auth.uid())::text and public.my_year_on() and not public.capsule_is_open());
create policy time_capsule_remove on storage.objects for delete to authenticated using (bucket_id = 'time-capsule' and (storage.foldername(name))[1] = (select auth.uid())::text and not public.capsule_is_open());
