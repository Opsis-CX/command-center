-- Becky 12/22: "View as > Agents" shows the Cedar Park form too, as a certified agent sees it. Only the view-as agent test account; real agents still certify.
set local lock_timeout = '3s';
create or replace function public.cp_form_ok() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(auth.uid() is not null and (public.is_staff() or public.qa_box('cpavail.setup')
    or exists (select 1 from public.role_preview_accounts r join public.profiles p on p.id = r.profile_id where r.profile_id = auth.uid() and p.role = 'agent')
    or exists (
    select 1 from public.quiz_attempts q join public.qa_program_settings s on s.key = 'cedar_park_requests' and s.value->>'course_id' = q.course_id::text
    where q.profile_id = auth.uid() and q.passed)), false)
$$;
