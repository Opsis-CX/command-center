-- Turri password resets (issue #131, Becky 12/8 in #apple-door):
-- "if Kerri, Sarah, or any admin ask for a password reset, please do it without needing approval from an admin first."
--
-- Admins can always ask. This list adds the non-admins who may ask too (Kerri Denter, Sarah).
-- Turri never sees or posts a password: she emails the person a "set a new password" link.
-- Edit the list any time, e.g.
--   update public.turri_settings set password_reset_ids = array_append(password_reset_ids, '<profile id>') where id;

alter table public.turri_settings
  add column if not exists password_reset_ids uuid[] not null default '{}';

-- Seed: Kerri Denter + staff named Sarah (active, not client/CSR logins). Check the result below.
update public.turri_settings s
set password_reset_ids = (
  select coalesce(array_agg(distinct x), '{}') from (
    select unnest(s.password_reset_ids) as x
    union
    select p.id from public.profiles p
    where coalesce(p.is_active, true)
      and p.client_id is null
      and coalesce(p.is_service_account, false) = false
      and coalesce(p.role, '') not ilike '%client%' and coalesce(p.role, '') not ilike '%csr%'
      and (p.full_name ilike 'Kerri Denter%' or p.full_name ilike 'Sarah %' or p.full_name ilike 'Sarah')
  ) t
)
where s.id;

-- Who ended up on the list (run this to double-check):
-- select p.id, p.full_name, p.role from public.profiles p
--   join public.turri_settings s on p.id = any(s.password_reset_ids) where s.id;
