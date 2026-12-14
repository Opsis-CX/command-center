-- 12/14/2026 (Becky): screen recording follow-ups.
--  1. Force Not Ready when a CSR isn't sharing every screen (screen recording on + require_share, default on):
--     going Ready is refused until all screens are shared, and a Ready CSR who stops sharing is set to Not Ready
--     ("Not sharing screens") — not while on a call; that happens when the call ends.
--  2. Screen recording on the portal billing statement once go-live is switched on (on_statement, staff only).
--  3. Turned on for the Opsis Test Brand workspace.

alter table public.cx_screen_rec_settings
  add column if not exists require_share boolean not null default true,
  add column if not exists on_statement boolean not null default false;

-- Is this person required to share every screen right now, and are they? (null = no requirement)
create or replace function public.screen_share_missing(p_profile uuid)
 returns boolean language sql stable security definer set search_path to 'public'
as $$
  select case when not exists (select 1 from profiles p join cx_screen_rec_settings s on s.client_id = p.client_id
                                where p.id = p_profile and s.enabled and s.require_share) then null
              else not exists (select 1 from cx_screen_share_state x where x.profile_id = p_profile
                                and x.updated_at > now() - interval '3 minutes' and x.shared >= x.screens and x.shared > 0) end
$$;
revoke all on function public.screen_share_missing(uuid) from public, anon;
grant execute on function public.screen_share_missing(uuid) to authenticated, service_role;

do $$
declare v text;
begin
  v := pg_get_functiondef('public.agent_set_status'::regproc);
  insert into public.qa_fn_backup(name, saved_at, def) values ('agent_set_status_20261214', now(), v);
  v := replace(v, '  insert into dialer_agent_state(profile_id, state, reason, since, inbound_ready)',
    '  if p_state = ''ready'' and coalesce(public.screen_share_missing(auth.uid()), false) then
    raise exception ''Share all of your screens before going Ready. Your company records screens on calls.'';
  end if;
  insert into dialer_agent_state(profile_id, state, reason, since, inbound_ready)');
  if v not like '%screen_share_missing%' then raise exception 'agent_set_status patch did not apply'; end if;
  execute v;
end $$;

create or replace function public.screen_share_report(p_shared integer, p_screens integer)
 returns void language plpgsql security definer set search_path to 'public'
as $$
begin
  if auth.uid() is null then return; end if;
  insert into cx_screen_share_state(profile_id, client_id, shared, screens, updated_at)
  values (auth.uid(), (select client_id from profiles where id = auth.uid()), greatest(0, coalesce(p_shared, 0)), greatest(1, least(coalesce(p_screens, 1), 4)), now())
  on conflict (profile_id) do update set shared = excluded.shared, screens = excluded.screens, client_id = excluded.client_id, updated_at = now();
  -- 12/14: Ready but not sharing every screen → Not Ready (never mid-call)
  if coalesce(public.screen_share_missing(auth.uid()), false) then
    update dialer_agent_state set state = 'not_ready', reason = 'Not sharing screens', since = now(), inbound_ready = false
     where profile_id = auth.uid() and state = 'ready';
  end if;
end $$;

-- Settings: expose + change the two new switches (require_share: account admins; on_statement: Opsis staff only).
do $$
declare v text;
begin
  v := pg_get_functiondef('public.screen_rec_settings_get'::regproc);
  insert into public.qa_fn_backup(name, saved_at, def) values ('screen_rec_settings_get_20261214', now(), v);
  v := replace(v, '''archive_list'', archive_list, ''can_price'', st)
                   from cx_screen_rec_settings', '''archive_list'', archive_list, ''can_price'', st,
                     ''require_share'', require_share, ''on_statement'', on_statement)
                   from cx_screen_rec_settings');
  v := replace(v, '''archive_price'', 5, ''archive_list'', 5, ''can_price'', st))', '''archive_price'', 5, ''archive_list'', 5, ''can_price'', st, ''require_share'', true, ''on_statement'', false))');
  if v not like '%require_share%' then raise exception 'screen_rec_settings_get patch did not apply'; end if;
  execute v;
end $$;

create or replace function public.screen_rec_flags_set(p_client uuid default null, p_require_share boolean default null, p_on_statement boolean default null)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare c uuid := coalesce(p_client, (select client_id from profiles where id = auth.uid()));
begin
  if c is null then raise exception 'Pick a workspace first.'; end if;
  perform public._fence_need(c);
  if not public.qa_client_access(c, true) then raise exception 'Only account admins can change screen recording.' using errcode = '42501'; end if;
  if p_on_statement is not null and not coalesce(public.is_staff(), false) then raise exception 'Only Opsis CX staff can change billing.' using errcode = '42501'; end if;
  insert into cx_screen_rec_settings(client_id, enabled, updated_by, updated_at) values (c, false, auth.uid(), now()) on conflict (client_id) do nothing;
  update cx_screen_rec_settings set require_share = coalesce(p_require_share, require_share), on_statement = coalesce(p_on_statement, on_statement),
         updated_by = auth.uid(), updated_at = now() where client_id = c;
  return public.screen_rec_settings_get(c);
end $$;
grant execute on function public.screen_rec_flags_set(uuid, boolean, boolean) to authenticated;

-- Billing statement: screen recording months (only once on_statement is on).
do $$
declare v text;
begin
  v := pg_get_functiondef('public.qa_portal_billing'::regproc);
  insert into public.qa_fn_backup(name, saved_at, def) values ('qa_portal_billing_20261214', now(), v);
  v := replace(v, '  return out;
end', '  if exists (select 1 from cx_screen_rec_settings s where s.client_id = p_client and s.on_statement) then
    out := out || jsonb_build_object(''screen_rec'', coalesce((
      select jsonb_agg(jsonb_build_object(''month'', u.month, ''users'', u.n,
               ''price'', coalesce(s.price_per_user, 15) + case when coalesce(s.archive_days, 0) > 0 then coalesce(s.archive_price, 5) else 0 end,
               ''amount'', round(u.n * (coalesce(s.price_per_user, 15) + case when coalesce(s.archive_days, 0) > 0 then coalesce(s.archive_price, 5) else 0 end), 2),
               ''partial'', u.month = date_trunc(''month'', now() at time zone ''America/New_York'')::date) order by u.month desc)
        from (select month, count(*) n from cx_screen_rec_usage where client_id = p_client
               and month >= (date_trunc(''month'', current_date) - make_interval(months => greatest(p_months, 1) - 1))::date group by month) u
        cross join cx_screen_rec_settings s where s.client_id = p_client), ''[]''::jsonb));
  end if;
  return out;
end');
  if v not like '%screen_rec%' then raise exception 'qa_portal_billing patch did not apply'; end if;
  execute v;
end $$;

-- Opsis Test Brand workspace: recording on.
insert into public.cx_screen_rec_settings(client_id, enabled, keep_days, archive_days, updated_at)
values ('5e57b7a0-0b1d-4d3a-9c11-7e57b7a0b001', true, 60, 0, now())
on conflict (client_id) do update set enabled = true, updated_at = now();
