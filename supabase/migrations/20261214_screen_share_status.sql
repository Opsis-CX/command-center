-- Supervisor alert for CSRs not sharing all their screens (Becky 12/14).
-- The CSR's browser reports how many screens it is sharing and how many it has (window.screen.isExtended → 2),
-- every minute while recording is on for their company. The Supervisor page lists logged-in CSRs who share fewer
-- screens than they have, or nothing, or whose browser hasn't checked in for 3 minutes.
create table if not exists public.cx_screen_share_state (
  profile_id uuid primary key, client_id uuid, shared int not null default 0, screens int not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.cx_screen_share_state enable row level security;

create or replace function public.screen_rec_my_setting()
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('on', coalesce((select s.enabled from profiles p join cx_screen_rec_settings s on s.client_id = p.client_id where p.id = auth.uid()), false))
$$;

create or replace function public.screen_share_report(p_shared int, p_screens int)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then return; end if;
  insert into cx_screen_share_state(profile_id, client_id, shared, screens, updated_at)
  values (auth.uid(), (select client_id from profiles where id = auth.uid()), greatest(0, coalesce(p_shared, 0)), greatest(1, least(coalesce(p_screens, 1), 4)), now())
  on conflict (profile_id) do update set shared = excluded.shared, screens = excluded.screens, client_id = excluded.client_id, updated_at = now();
end $$;

create or replace function public.screen_share_issues(p_client uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare sc record;
begin
  select * into sc from public.sup_scope(p_client);
  if not exists (select 1 from cx_screen_rec_settings where client_id = sc.client_id and enabled) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'brand', p.portal_brand, 'location', p.portal_location,
      'state', d.state, 'shared', coalesce(x.shared, 0), 'screens', coalesce(x.screens, 1),
      'issue', case when x.profile_id is null or x.updated_at < now() - interval '3 minutes' or coalesce(x.shared, 0) = 0 then 'Not sharing any screen'
                    else 'Sharing ' || x.shared || ' of ' || x.screens || ' screens' end) order by p.full_name)
    from profiles p
    join dialer_agent_state d on d.profile_id = p.id and coalesce(d.state, 'offline') <> 'offline'
    left join cx_screen_share_state x on x.profile_id = p.id
    where p.client_id = sc.client_id and lower(coalesce(p.role, '')) = 'csr' and coalesce(p.is_active, true)
      and (sc.brand is null or p.portal_brand = sc.brand)
      and (sc.location is null or lower(coalesce(p.portal_location, '')) = lower(sc.location))
      and (x.profile_id is null or x.updated_at < now() - interval '3 minutes' or coalesce(x.shared, 0) < coalesce(x.screens, 1))), '[]'::jsonb);
end $$;

revoke execute on function public.screen_rec_my_setting(), public.screen_share_report(int, int), public.screen_share_issues(uuid) from public, anon;
grant execute on function public.screen_rec_my_setting(), public.screen_share_report(int, int), public.screen_share_issues(uuid) to authenticated;
