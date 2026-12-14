-- Screen recording retention (Becky 12/14): keep 60 days in Supabase for fast playback (default), then optionally
-- move to Amazon S3 Glacier Instant Retrieval for up to 1–2 years (the "1-year archive" add-on).
-- Moving and deleting is done by edge function screen-rec-cleanup (hourly). Archived files play through edge fn screen-rec-url.
alter table public.cx_screen_rec_settings alter column keep_days set default 60;
update public.cx_screen_rec_settings set keep_days = 60 where keep_days = 30;
alter table public.cx_screen_rec_settings
  add column if not exists archive_days int not null default 0,          -- 0 = off; 365 / 730 = total days kept
  add column if not exists archive_price numeric not null default 5,
  add column if not exists archive_list numeric not null default 5;
alter table public.cx_screen_recordings
  add column if not exists archived_at timestamptz,
  add column if not exists archive_bucket text;

create table if not exists public.cx_screen_rec_archive_runs (
  id bigserial primary key, ran_at timestamptz not null default now(), ready boolean, moved int default 0, deleted int default 0, error text
);
alter table public.cx_screen_rec_archive_runs enable row level security;

-- what the job should do next (service role only)
create or replace function public.screen_rec_due(p_kind text, p_limit int default 50)
returns table(interaction_id uuid, client_id uuid, path text, extra_paths text[], archived_at timestamptz, archive_bucket text)
language sql stable security definer set search_path to 'public' as $$
  select r.interaction_id, r.client_id, r.path, r.extra_paths, r.archived_at, r.archive_bucket
  from cx_screen_recordings r left join cx_screen_rec_settings s on s.client_id = r.client_id
  where case p_kind
    when 'archive' then r.archived_at is null and coalesce(s.archive_days, 0) > coalesce(s.keep_days, 60)
                        and r.created_at < now() - make_interval(days => coalesce(s.keep_days, 60))
                        and r.created_at >= now() - make_interval(days => s.archive_days)
    when 'delete' then r.created_at < now() - make_interval(days => greatest(coalesce(s.keep_days, 60),
                        case when coalesce(s.archive_days, 0) > 0 then s.archive_days else 0 end,
                        case when r.archived_at is not null then coalesce(nullif(s.archive_days, 0), 365) else 0 end))
    else false end
  order by r.created_at limit greatest(1, least(p_limit, 500))
$$;
revoke execute on function public.screen_rec_due(text, int) from public, anon, authenticated;

create or replace function public.screen_rec_settings_get(p_client uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare c uuid := coalesce(p_client, (select client_id from profiles where id = auth.uid())); st boolean := coalesce(public.is_staff(), false); run jsonb;
begin
  if c is null then return jsonb_build_object('enabled', false, 'keep_days', 60, 'no_client', true); end if;
  perform public._fence_need(c);
  if not public.qa_client_access(c) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if st then select to_jsonb(x) - 'id' into run from (select * from cx_screen_rec_archive_runs order by ran_at desc limit 1) x; end if;
  return coalesce((select jsonb_build_object('enabled', enabled, 'keep_days', keep_days, 'archive_days', archive_days, 'updated_at', updated_at, 'client_id', c,
                     'list_price', list_price, 'price_per_user', price_per_user, 'archive_price', archive_price, 'archive_list', archive_list, 'can_price', st)
                   from cx_screen_rec_settings where client_id = c),
                  jsonb_build_object('enabled', false, 'keep_days', 60, 'archive_days', 0, 'client_id', c, 'list_price', 15, 'price_per_user', 15,
                     'archive_price', 5, 'archive_list', 5, 'can_price', st))
         || jsonb_build_object('archive_run', run);
end $$;

drop function if exists public.screen_rec_settings_set(uuid, boolean, int);
create or replace function public.screen_rec_settings_set(p_client uuid default null, p_enabled boolean default false, p_keep_days int default 60, p_archive_days int default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare c uuid := coalesce(p_client, (select client_id from profiles where id = auth.uid())); k int := greatest(7, least(90, coalesce(p_keep_days, 60))); a int;
begin
  if c is null then raise exception 'Pick a workspace first.'; end if;
  perform public._fence_need(c);
  if not public.qa_client_access(c, true) then raise exception 'Only account admins can change screen recording.' using errcode = '42501'; end if;
  a := case when p_archive_days is null then (select archive_days from cx_screen_rec_settings where client_id = c)
            when p_archive_days <= 0 then 0 else least(730, greatest(365, p_archive_days)) end;
  insert into cx_screen_rec_settings(client_id, enabled, keep_days, archive_days, updated_by, updated_at)
  values (c, coalesce(p_enabled, false), k, coalesce(a, 0), auth.uid(), now())
  on conflict (client_id) do update set enabled = excluded.enabled, keep_days = excluded.keep_days, archive_days = excluded.archive_days, updated_by = excluded.updated_by, updated_at = now();
  update cx_screen_recordings set delete_after = created_at + make_interval(days => greatest(k, coalesce(a, 0))) where client_id = c;
  return public.screen_rec_settings_get(c);
end $$;

drop function if exists public.screen_rec_price_set(uuid, numeric, numeric);
create or replace function public.screen_rec_price_set(p_client uuid, p_price numeric, p_list numeric default 15, p_archive_price numeric default null, p_archive_list numeric default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  if not coalesce(public.is_staff(), false) then raise exception 'Only Opsis CX staff can set prices.' using errcode = '42501'; end if;
  perform public._fence_need(p_client);
  insert into cx_screen_rec_settings(client_id, price_per_user, list_price, archive_price, archive_list, updated_by, updated_at)
  values (p_client, greatest(0, p_price), greatest(0, coalesce(p_list, 15)), greatest(0, coalesce(p_archive_price, 5)), greatest(0, coalesce(p_archive_list, 5)), auth.uid(), now())
  on conflict (client_id) do update set price_per_user = excluded.price_per_user, list_price = excluded.list_price,
    archive_price = coalesce(p_archive_price, cx_screen_rec_settings.archive_price), archive_list = coalesce(p_archive_list, cx_screen_rec_settings.archive_list),
    updated_by = excluded.updated_by, updated_at = now();
  return public.screen_rec_settings_get(p_client);
end $$;

-- usage: amount includes the archive add-on per recorded user while the archive is on
create or replace function public.screen_rec_usage(p_client uuid default null, p_months int default 3)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare c uuid := coalesce(p_client, (select client_id from profiles where id = auth.uid())); pr numeric; lp numeric; ap numeric; ad int;
begin
  if c is null then return '[]'::jsonb; end if;
  perform public._fence_need(c);
  if not public.qa_client_access(c) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select price_per_user, list_price, archive_price, archive_days into pr, lp, ap, ad from cx_screen_rec_settings where client_id = c;
  ap := case when coalesce(ad, 0) > 0 then coalesce(ap, 5) else 0 end;
  return coalesce((select jsonb_agg(jsonb_build_object('month', m.mon, 'users', coalesce(u.n, 0), 'recordings', coalesce(u.r, 0),
             'price', coalesce(pr, 15), 'list_price', coalesce(lp, 15), 'archive_price', ap,
             'amount', round(coalesce(u.n, 0) * (coalesce(pr, 15) + ap), 2),
             'partial', m.mon = date_trunc('month', now() at time zone 'America/New_York')::date) order by m.mon desc)
    from (select (date_trunc('month', now() at time zone 'America/New_York') - make_interval(months => g))::date mon
          from generate_series(0, greatest(1, least(p_months, 24)) - 1) g) m
    left join (select month, count(*) n, sum(recordings) r from cx_screen_rec_usage where client_id = c group by month) u on u.month = m.mon), '[]'::jsonb);
end $$;

create or replace function public._screen_rec_row(p_interaction uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('path', r.path, 'paths', array_prepend(r.path, r.extra_paths), 'secs', r.secs, 'pauses', r.pauses,
                            'created_at', r.created_at, 'delete_after', r.delete_after, 'archived', r.archived_at is not null)
  from cx_screen_recordings r where r.interaction_id = p_interaction
    and (public.is_staff() or public.qa_client_access(r.client_id))
$$;

-- new recordings: delete_after reflects the archive when it's on
create or replace function public.screen_rec_saved(p_interaction uuid, p_secs int, p_bytes bigint, p_pauses jsonb, p_screens int default 1)
returns void language plpgsql security definer set search_path to 'public' as $$
declare i record; k int; a int; extra text[];
begin
  select * into i from cx_interactions where id = p_interaction;
  if i.id is null or auth.uid() not in (i.agent_id, i.first_agent_id) then raise exception 'Not your call' using errcode = '42501'; end if;
  select keep_days, archive_days into k, a from cx_screen_rec_settings where client_id = i.client_id;
  extra := coalesce((select array_agg(i.id::text || '-' || g || '.webm' order by g) from generate_series(2, least(greatest(coalesce(p_screens, 1), 1), 4)) g), '{}');
  insert into cx_screen_recordings(interaction_id, client_id, agent_id, path, extra_paths, secs, bytes, pauses, delete_after)
  values (i.id, i.client_id, auth.uid(), i.id::text || '.webm', extra, p_secs, p_bytes, coalesce(p_pauses, '[]'::jsonb),
          now() + make_interval(days => greatest(coalesce(k, 60), coalesce(a, 0))))
  on conflict (interaction_id) do update set secs = excluded.secs, bytes = excluded.bytes, pauses = excluded.pauses, extra_paths = excluded.extra_paths, created_at = now();
end $$;

grant execute on function public.screen_rec_settings_get(uuid), public.screen_rec_settings_set(uuid, boolean, int, int),
  public.screen_rec_price_set(uuid, numeric, numeric, numeric, numeric), public.screen_rec_usage(uuid, int),
  public.screen_rec_saved(uuid, int, bigint, jsonb, int) to authenticated;
