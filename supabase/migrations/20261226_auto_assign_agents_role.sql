-- Every new (or returning) agent gets the "Agents" access role by itself. Applied 12/26/2026.
create or replace function public.tg_auto_agents_role() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_role constant uuid := 'd6cbe04d-d59f-4f4c-bfc2-406974d0da6f'; v_sub text; v_claims text;
begin
  if tg_op = 'UPDATE' and new.role is not distinct from old.role and new.is_active is not distinct from old.is_active then return null; end if;
  if lower(btrim(coalesce(new.role, ''))) <> 'agent' or not coalesce(new.is_active, true) or new.client_id is not null
     or coalesce(new.is_admin, false) or coalesce(new.is_service_account, false) then return null; end if;
  if exists (select 1 from access_assignments where profile_id = new.id)
     or not exists (select 1 from access_roles where id = v_role and archived_at is null and not is_owner) then return null; end if;
  begin
    -- run as the system, so whoever sets up the account doesn't need permission to assign roles
    v_sub := current_setting('request.jwt.claim.sub', true); v_claims := current_setting('request.jwt.claims', true);
    perform set_config('request.jwt.claim.sub', '', true); perform set_config('request.jwt.claims', '', true);
    insert into access_assignments (profile_id, role_id, scope_type) values (new.id, v_role, 'all');
    insert into access_audit_log (actor_id, action, target_role, target_profile, detail)
    values (nullif(nullif(v_claims, '')::jsonb->>'sub', '')::uuid, 'assign.auto', v_role, new.id, jsonb_build_object('scope', 'all', 'why', 'new agent'));
    perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true); perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  exception when others then
    raise warning 'auto Agents role failed for %: %', new.id, sqlerrm;  -- never block account setup
  end;
  return null;
end $$;
revoke execute on function public.tg_auto_agents_role() from public, anon, authenticated;
drop trigger if exists trg_auto_agents_role on public.profiles;
create trigger trg_auto_agents_role after insert or update of role, is_active on public.profiles
for each row execute function public.tg_auto_agents_role();
