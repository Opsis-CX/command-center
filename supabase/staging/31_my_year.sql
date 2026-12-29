-- My 2027 (Becky, 12/28/2026): vision board shown once a day at login + private daily habits.
-- Boards are private to their owner (admins included) unless the owner shares them. Habits are always private.
create table if not exists public.my_year_settings (
  id boolean primary key default true check (id),
  audience text not null default 'preview' check (audience in ('preview','team','everyone')),
  preview_ids uuid[] not null default '{}',
  recipe_form_id uuid references public.forms(id) on delete set null,
  capsule_form_id uuid references public.forms(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.my_year_settings(id, preview_ids) values (true, array['2825c623-847e-4747-9234-ee5579f1afcb'::uuid]) on conflict do nothing;

create table if not exists public.vision_boards (
  profile_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  word text check (length(word) <= 40),
  statement text check (length(statement) <= 400),
  shared boolean not null default false,
  show_daily boolean not null default true,
  last_shown date,
  updated_at timestamptz not null default now()
);
create table if not exists public.vision_tiles (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  body text check (length(body) <= 160),
  image_path text,
  color text not null default 'teal',
  done boolean not null default false,
  sort double precision not null default extract(epoch from clock_timestamp()),
  created_at timestamptz not null default now(),
  check (body is not null or image_path is not null),
  check (image_path is null or split_part(image_path,'/',1) = profile_id::text)
);
create index if not exists vision_tiles_owner on public.vision_tiles(profile_id, sort);
create table if not exists public.my_habits (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  icon text not null default '✨' check (length(icon) <= 8),
  target numeric check (target > 0 and target <= 100000),
  unit text check (length(unit) <= 20),
  active boolean not null default true,
  sort double precision not null default extract(epoch from clock_timestamp()),
  unique (id, profile_id)
);
create index if not exists my_habits_owner on public.my_habits(profile_id);
create table if not exists public.my_habit_days (
  habit_id uuid not null,
  profile_id uuid not null default auth.uid(),
  day date not null,
  amount numeric not null default 0 check (amount >= 0 and amount <= 200000),
  done boolean not null default false,
  primary key (habit_id, day),
  foreign key (habit_id, profile_id) references public.my_habits(id, profile_id) on delete cascade
);
create index if not exists my_habit_days_owner on public.my_habit_days(profile_id, day);

create or replace function public.my_year_on() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from profiles p, my_year_settings s
    where p.id = auth.uid() and p.is_active and p.client_id is null and not coalesce(p.is_service_account,false)
      and coalesce(lower(p.role),'') not in ('','client','csr','service')
      and (s.audience = 'everyone' or p.id = any(s.preview_ids)
           or (s.audience = 'team' and p.id in (select t.id from eod_team() t))));
$$;
create or replace function public.my_year_board_shared(p_owner text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select my_year_on() and exists (select 1 from vision_boards b where b.profile_id::text = p_owner and b.shared);
$$;
create or replace function public.my_year_shared() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when not my_year_on() then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'word', b.word, 'statement', b.statement,
      'tiles', coalesce((select jsonb_agg(to_jsonb(t) order by t.sort) from vision_tiles t where t.profile_id = p.id), '[]'::jsonb)) order by p.full_name)
    from vision_boards b join profiles p on p.id = b.profile_id
    where b.shared and p.is_active and p.id <> auth.uid()), '[]'::jsonb) end;
$$;
-- One team number, no names, and only once three or more people are taking part.
create or replace function public.my_year_team_week() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when my_year_on() and count(distinct profile_id) >= 3
    then jsonb_build_object('people', count(distinct profile_id), 'done', count(*)) end
  from my_habit_days where done and day > (now() at time zone 'America/New_York')::date - 7;
$$;
create or replace function public.my_year_info() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when my_year_on() then jsonb_build_object('on', true, 'audience', s.audience,
    'recipe', (select jsonb_build_object('id', f.id, 'status', f.status) from forms f where f.id = s.recipe_form_id and (f.status = 'live' or is_admin())),
    'capsule', (select jsonb_build_object('id', f.id, 'status', f.status) from forms f where f.id = s.capsule_form_id and (f.status = 'live' or is_admin())))
    else jsonb_build_object('on', false) end
  from my_year_settings s;
$$;
create or replace function public.my_year_set_audience(p_audience text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Only an admin can change who sees My 2027.'; end if;
  update my_year_settings set audience = p_audience, updated_at = now() where id;
end $$;
revoke all on function public.my_year_on(), public.my_year_board_shared(text), public.my_year_shared(), public.my_year_team_week(), public.my_year_info(), public.my_year_set_audience(text) from public, anon;
grant execute on function public.my_year_on(), public.my_year_board_shared(text), public.my_year_shared(), public.my_year_team_week(), public.my_year_info(), public.my_year_set_audience(text) to authenticated;

alter table public.my_year_settings enable row level security;
alter table public.vision_boards enable row level security;
alter table public.vision_tiles enable row level security;
alter table public.my_habits enable row level security;
alter table public.my_habit_days enable row level security;
revoke all on public.my_year_settings, public.vision_boards, public.vision_tiles, public.my_habits, public.my_habit_days from anon;
do $$ declare t text; begin
  foreach t in array array['vision_boards','vision_tiles','my_habits','my_habit_days'] loop
    execute format('drop policy if exists own_only on public.%I', t);
    execute format('create policy own_only on public.%I for all to authenticated using (profile_id = (select auth.uid())) with check (profile_id = (select auth.uid()) and (select public.my_year_on()))', t);
  end loop; end $$;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('vision-boards','vision-boards',false,5242880,array['image/jpeg','image/png','image/webp']) on conflict (id) do nothing;
drop policy if exists vision_boards_read on storage.objects;
drop policy if exists vision_boards_add on storage.objects;
drop policy if exists vision_boards_remove on storage.objects;
create policy vision_boards_read on storage.objects for select to authenticated using (bucket_id = 'vision-boards' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.my_year_board_shared((storage.foldername(name))[1])));
create policy vision_boards_add on storage.objects for insert to authenticated with check (bucket_id = 'vision-boards' and (storage.foldername(name))[1] = (select auth.uid())::text and public.my_year_on());
create policy vision_boards_remove on storage.objects for delete to authenticated using (bucket_id = 'vision-boards' and (storage.foldername(name))[1] = (select auth.uid())::text);
