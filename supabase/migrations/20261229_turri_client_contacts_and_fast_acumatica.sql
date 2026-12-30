-- Applied live 12/29/2026 (Becky).
-- 1) Client contacts Turri can read. security_invoker: the asker's own profile access applies.
create or replace view public.turri_client_contacts with (security_invoker = true) as
select p.id as profile_id, p.full_name as name, c.name as client, p.portal_brand as brand, p.portal_location as location,
       case lower(coalesce(p.portal_role, ''))
         when 'gm' then 'GM' when 'rm' then 'RM' when 'csr' then 'CSR'
         when 'manager' then 'Manager' when 'coach' then 'Coach'
         when 'admin' then 'Client admin' when 'viewer' then 'Viewer'
         when '' then case when p.role = 'csr' then 'CSR' else 'Not set' end
         else p.portal_role end as contact_role,
       p.email
from public.profiles p
join public.clients c on c.id = p.client_id
where p.is_active and p.role in ('client', 'csr') and not coalesce(p.is_service_account, false)
  and c.archived_at is null and p.full_name !~* '\ytest\y'
  and coalesce(p.email, '') !~* '@(opsiscx\.com|turritopsisconsulting\.com)$'
  and coalesce(p.email, '') !~* '\.invalid$';
revoke all on public.turri_client_contacts from anon, authenticated;
grant select on public.turri_client_contacts to authenticated, service_role;
-- The turri_sources row "turri_client_contacts" (columns, description, in_posts=false) was added live with this.

-- 2) Same access rule, checked once per search instead of once per row (110k rows took 43 seconds).
alter policy acu_opps_read on public.acu_opps using ((select public.can_use_broccoli()));
alter policy acu_contacts_read on public.acu_contacts using ((select public.can_use_broccoli()));
