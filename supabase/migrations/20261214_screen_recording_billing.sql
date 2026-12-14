-- Screen recording billing (Becky 12/14): per user per month, counting only users recorded that month.
-- List price $15; GarageCo founders rate $5. Opsis staff set the price; client admins only see it.
-- Usage is kept in its own table so it survives the recordings being deleted after the retention period.

alter table public.cx_screen_rec_settings
  add column if not exists list_price numeric(8,2) not null default 15,
  add column if not exists price_per_user numeric(8,2) not null default 15;

create table if not exists public.cx_screen_rec_usage (
  client_id uuid not null, month date not null, agent_id uuid not null,
  recordings int not null default 1, first_at timestamptz not null default now(),
  primary key (client_id, month, agent_id)
);
alter table public.cx_screen_rec_usage enable row level security;

create or replace function public.trg_screen_rec_usage()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.client_id is not null and new.agent_id is not null then
    insert into cx_screen_rec_usage(client_id, month, agent_id)
    values (new.client_id, date_trunc('month', now() at time zone 'America/New_York')::date, new.agent_id)
    on conflict (client_id, month, agent_id) do update set recordings = cx_screen_rec_usage.recordings + 1;
  end if;
  return new;
end $$;
drop trigger if exists screen_rec_usage on public.cx_screen_recordings;
create trigger screen_rec_usage after insert on public.cx_screen_recordings
  for each row execute function public.trg_screen_rec_usage();

-- Settings now include the price (read-only for client admins).
create or replace function public.screen_rec_settings_get(p_client uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare c uuid := coalesce(p_client, (select client_id from profiles where id = auth.uid()));
begin
  if c is null then return jsonb_build_object('enabled', false, 'keep_days', 30, 'no_client', true); end if;
  perform public._fence_need(c);
  if not public.qa_client_access(c) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((select jsonb_build_object('enabled', enabled, 'keep_days', keep_days, 'updated_at', updated_at, 'client_id', c,
                     'list_price', list_price, 'price_per_user', price_per_user, 'can_price', coalesce(public.is_staff(), false))
                   from cx_screen_rec_settings where client_id = c),
                  jsonb_build_object('enabled', false, 'keep_days', 30, 'client_id', c, 'list_price', 15, 'price_per_user', 15, 'can_price', coalesce(public.is_staff(), false)));
end $$;

-- Opsis staff only: set the client's price.
create or replace function public.screen_rec_price_set(p_client uuid, p_price numeric, p_list numeric default 15)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not coalesce(public.is_staff(), false) then raise exception 'Only Opsis CX staff can set prices.' using errcode = '42501'; end if;
  perform public._fence_need(p_client);
  insert into cx_screen_rec_settings(client_id, price_per_user, list_price, updated_by, updated_at)
  values (p_client, greatest(0, p_price), greatest(0, coalesce(p_list, 15)), auth.uid(), now())
  on conflict (client_id) do update set price_per_user = excluded.price_per_user, list_price = excluded.list_price, updated_by = excluded.updated_by, updated_at = now();
  return public.screen_rec_settings_get(p_client);
end $$;

-- Billable users per month: users recorded at least once that month × the client's price.
create or replace function public.screen_rec_usage(p_client uuid default null, p_months int default 3)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare c uuid := coalesce(p_client, (select client_id from profiles where id = auth.uid())); pr numeric; lp numeric;
begin
  if c is null then return '[]'::jsonb; end if;
  perform public._fence_need(c);
  if not public.qa_client_access(c) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select price_per_user, list_price into pr, lp from cx_screen_rec_settings where client_id = c;
  return coalesce((select jsonb_agg(jsonb_build_object('month', m.mon, 'users', coalesce(u.n, 0), 'recordings', coalesce(u.r, 0),
             'price', coalesce(pr, 15), 'list_price', coalesce(lp, 15), 'amount', round(coalesce(u.n, 0) * coalesce(pr, 15), 2),
             'partial', m.mon = date_trunc('month', now() at time zone 'America/New_York')::date) order by m.mon desc)
    from (select (date_trunc('month', now() at time zone 'America/New_York') - make_interval(months => g))::date mon
          from generate_series(0, greatest(1, least(p_months, 24)) - 1) g) m
    left join (select month, count(*) n, sum(recordings) r from cx_screen_rec_usage where client_id = c group by month) u on u.month = m.mon), '[]'::jsonb);
end $$;

revoke execute on function public.screen_rec_price_set(uuid, numeric, numeric), public.screen_rec_usage(uuid, int) from public, anon;
grant execute on function public.screen_rec_price_set(uuid, numeric, numeric), public.screen_rec_usage(uuid, int) to authenticated;

-- GarageCo founders rate: $5 per recorded user per month (list $15). Recording itself stays OFF.
insert into public.cx_screen_rec_settings(client_id, enabled, list_price, price_per_user)
values ('c7c50cda-92a6-4665-baa3-3e207f853326', false, 15, 5)
on conflict (client_id) do update set list_price = 15, price_per_user = 5;

-- Two (or more) screens (Becky 12/14): each shared screen is its own file: <interaction>.webm, <interaction>-2.webm…
alter table public.cx_screen_recordings add column if not exists extra_paths text[] not null default '{}';

create or replace function public.screen_rec_can_upload(p_name text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from cx_interactions i join cx_screen_rec_settings s on s.client_id = i.client_id and s.enabled
    where i.id::text = left(p_name, 36) and auth.uid() in (i.agent_id, i.first_agent_id)
      and i.created_at > now() - interval '1 day')
$$;

create or replace function public.screen_rec_can_view(p_name text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from cx_screen_recordings r where (r.path = p_name or p_name = any(r.extra_paths))
    and (public.is_staff() or public.qa_client_access(r.client_id)))
$$;

create or replace function public.screen_rec_saved(p_interaction uuid, p_secs int, p_bytes bigint, p_pauses jsonb, p_screens int default 1)
returns void language plpgsql security definer set search_path to 'public' as $$
declare i record; k int; extra text[];
begin
  select * into i from cx_interactions where id = p_interaction;
  if i.id is null or auth.uid() not in (i.agent_id, i.first_agent_id) then raise exception 'Not your call' using errcode = '42501'; end if;
  select keep_days into k from cx_screen_rec_settings where client_id = i.client_id;
  extra := coalesce((select array_agg(i.id::text || '-' || g || '.webm' order by g) from generate_series(2, least(greatest(coalesce(p_screens, 1), 1), 4)) g), '{}');
  insert into cx_screen_recordings(interaction_id, client_id, agent_id, path, extra_paths, secs, bytes, pauses, delete_after)
  values (i.id, i.client_id, auth.uid(), i.id::text || '.webm', extra, p_secs, p_bytes, coalesce(p_pauses, '[]'::jsonb), now() + make_interval(days => coalesce(k, 30)))
  on conflict (interaction_id) do update set secs = excluded.secs, bytes = excluded.bytes, pauses = excluded.pauses, extra_paths = excluded.extra_paths, created_at = now();
end $$;
drop function if exists public.screen_rec_saved(uuid, int, bigint, jsonb);
revoke execute on function public.screen_rec_saved(uuid, int, bigint, jsonb, int) from public, anon;
grant execute on function public.screen_rec_saved(uuid, int, bigint, jsonb, int) to authenticated;

create or replace function public._screen_rec_row(p_interaction uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('path', r.path, 'paths', array_prepend(r.path, r.extra_paths), 'secs', r.secs, 'pauses', r.pauses, 'created_at', r.created_at, 'delete_after', r.delete_after)
  from cx_screen_recordings r where r.interaction_id = p_interaction
    and (public.is_staff() or public.qa_client_access(r.client_id))
$$;
