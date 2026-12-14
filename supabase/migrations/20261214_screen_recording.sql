-- Screen recording on calls (Becky 12/14, Rob's requirements 86 + 94).
-- OFF for every client until an admin turns it on (Phone setup → Advanced engine → Screen recording),
-- so nothing runs in anyone's browser until then. The CSR's browser records its own screen only while it is on a
-- call (paused during payment), at low frame rate and bit rate, and uploads one file after the call.

create table if not exists public.cx_screen_rec_settings (
  client_id uuid primary key references public.clients(id) on delete cascade,
  enabled boolean not null default false,
  keep_days int not null default 30 check (keep_days between 7 and 365),
  updated_by uuid, updated_at timestamptz not null default now()
);
alter table public.cx_screen_rec_settings enable row level security;

create table if not exists public.cx_screen_recordings (
  interaction_id uuid primary key references public.cx_interactions(id) on delete cascade,
  client_id uuid, agent_id uuid, path text not null,
  secs int, bytes bigint, pauses jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(), delete_after timestamptz
);
alter table public.cx_screen_recordings enable row level security;
create index if not exists cx_screen_recordings_delete_after on public.cx_screen_recordings(delete_after);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('screen-recordings', 'screen-recordings', false, 104857600, array['video/webm', 'video/mp4'])
on conflict (id) do nothing;

-- Admin settings (client admins + Opsis staff who can manage the phone setup)
create or replace function public.screen_rec_settings_get(p_client uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public._fence_need(p_client);
  if not public.qa_client_access(p_client) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((select jsonb_build_object('enabled', enabled, 'keep_days', keep_days, 'updated_at', updated_at)
                   from cx_screen_rec_settings where client_id = p_client), jsonb_build_object('enabled', false, 'keep_days', 30));
end $$;

create or replace function public.screen_rec_settings_set(p_client uuid, p_enabled boolean, p_keep_days int)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
  perform public._fence_need(p_client);
  if not public.qa_client_access(p_client, true) then raise exception 'Only account admins can change screen recording.' using errcode = '42501'; end if;
  insert into cx_screen_rec_settings(client_id, enabled, keep_days, updated_by, updated_at)
  values (p_client, coalesce(p_enabled, false), greatest(7, least(365, coalesce(p_keep_days, 30))), auth.uid(), now())
  on conflict (client_id) do update set enabled = excluded.enabled, keep_days = excluded.keep_days, updated_by = excluded.updated_by, updated_at = now();
  return public.screen_rec_settings_get(p_client);
end $$;

-- Asked by the CSR's browser when a call connects: record this call?
create or replace function public.screen_rec_config(p_interaction uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce((
    select jsonb_build_object('on', s.enabled, 'keep_days', s.keep_days, 'fps', 4, 'kbps', 250)
    from cx_interactions i join cx_screen_rec_settings s on s.client_id = i.client_id
    where i.id = p_interaction and auth.uid() in (i.agent_id, i.first_agent_id) and s.enabled), jsonb_build_object('on', false))
$$;

-- Upload rights: the file must be named after a call this CSR is (or was) on, in a client that records screens.
create or replace function public.screen_rec_can_upload(p_name text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from cx_interactions i join cx_screen_rec_settings s on s.client_id = i.client_id and s.enabled
    where i.id::text = split_part(p_name, '.', 1) and auth.uid() in (i.agent_id, i.first_agent_id)
      and i.created_at > now() - interval '1 day')
$$;

create or replace function public.screen_rec_can_view(p_name text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from cx_screen_recordings r where r.path = p_name
    and (public.is_staff() or public.qa_client_access(r.client_id)))
$$;

drop policy if exists "screen rec upload" on storage.objects;
create policy "screen rec upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'screen-recordings' and public.screen_rec_can_upload(name));
drop policy if exists "screen rec view" on storage.objects;
create policy "screen rec view" on storage.objects for select to authenticated
  using (bucket_id = 'screen-recordings' and public.screen_rec_can_view(name));

-- Saved by the CSR's browser after the upload.
create or replace function public.screen_rec_saved(p_interaction uuid, p_secs int, p_bytes bigint, p_pauses jsonb)
returns void language plpgsql security definer set search_path to 'public' as $$
declare i record; k int;
begin
  select * into i from cx_interactions where id = p_interaction;
  if i.id is null or auth.uid() not in (i.agent_id, i.first_agent_id) then raise exception 'Not your call' using errcode = '42501'; end if;
  select keep_days into k from cx_screen_rec_settings where client_id = i.client_id;
  insert into cx_screen_recordings(interaction_id, client_id, agent_id, path, secs, bytes, pauses, delete_after)
  values (i.id, i.client_id, auth.uid(), i.id::text || '.webm', p_secs, p_bytes, coalesce(p_pauses, '[]'::jsonb), now() + make_interval(days => coalesce(k, 30)))
  on conflict (interaction_id) do update set secs = excluded.secs, bytes = excluded.bytes, pauses = excluded.pauses, created_at = now();
end $$;

-- Call review: the screen recording behind a reviewed call (ai_qa_calls.external_id = 'cx:<interaction>').
-- SECURITY INVOKER for the call lookup, so the caller only finds calls they can already see.
create or replace function public.screen_rec_for_call(p_call uuid)
returns jsonb language plpgsql stable set search_path to 'public' as $$
declare ext text; iid uuid;
begin
  select external_id into ext from ai_qa_calls where id = p_call;
  if ext is null or ext not like 'cx:%' then return null; end if;
  iid := substr(ext, 4)::uuid;
  return public._screen_rec_row(iid);
end $$;

create or replace function public._screen_rec_row(p_interaction uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('path', r.path, 'secs', r.secs, 'pauses', r.pauses, 'created_at', r.created_at, 'delete_after', r.delete_after)
  from cx_screen_recordings r where r.interaction_id = p_interaction
    and (public.is_staff() or public.qa_client_access(r.client_id))
$$;

revoke execute on function public.screen_rec_settings_get(uuid), public.screen_rec_settings_set(uuid, boolean, int),
  public.screen_rec_config(uuid), public.screen_rec_saved(uuid, int, bigint, jsonb), public.screen_rec_for_call(uuid),
  public._screen_rec_row(uuid) from public, anon;
grant execute on function public.screen_rec_settings_get(uuid), public.screen_rec_settings_set(uuid, boolean, int),
  public.screen_rec_config(uuid), public.screen_rec_saved(uuid, int, bigint, jsonb), public.screen_rec_for_call(uuid),
  public._screen_rec_row(uuid) to authenticated;

-- Same day: p_client optional (falls back to the caller's own client) so Phone setup can call it without one.
create or replace function public.screen_rec_settings_get(p_client uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare c uuid := coalesce(p_client, (select client_id from profiles where id = auth.uid()));
begin
  if c is null then return jsonb_build_object('enabled', false, 'keep_days', 30, 'no_client', true); end if;
  perform public._fence_need(c);
  if not public.qa_client_access(c) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return coalesce((select jsonb_build_object('enabled', enabled, 'keep_days', keep_days, 'updated_at', updated_at, 'client_id', c)
                   from cx_screen_rec_settings where client_id = c), jsonb_build_object('enabled', false, 'keep_days', 30, 'client_id', c));
end $$;

create or replace function public.screen_rec_settings_set(p_client uuid default null, p_enabled boolean default false, p_keep_days int default 30)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare c uuid := coalesce(p_client, (select client_id from profiles where id = auth.uid()));
begin
  if c is null then raise exception 'Pick a workspace first.'; end if;
  perform public._fence_need(c);
  if not public.qa_client_access(c, true) then raise exception 'Only account admins can change screen recording.' using errcode = '42501'; end if;
  insert into cx_screen_rec_settings(client_id, enabled, keep_days, updated_by, updated_at)
  values (c, coalesce(p_enabled, false), greatest(7, least(365, coalesce(p_keep_days, 30))), auth.uid(), now())
  on conflict (client_id) do update set enabled = excluded.enabled, keep_days = excluded.keep_days, updated_by = excluded.updated_by, updated_at = now();
  return public.screen_rec_settings_get(c);
end $$;
