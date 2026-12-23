-- People with "See everyone's course scores and certification progress" can read the records behind the Certifications page.
-- Before this, only certification staff and admins could, so the box showed an empty grid to anyone else (Becky 12/23, for Kerri and Sarah).
create policy acr_read_records on public.agent_cert_records for select to authenticated
  using ((select public._new_perms() and public.has_perm('learning.records')));
