-- Becky 12/22: everyone on the team except agents gets the Cedar Park page. Agents still open it by passing the Cedar Park certification. Clients and CSRs never do.
set local lock_timeout = '3s';
create or replace function public.cp_form_ok() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(auth.uid() is not null and (public.is_staff() or public.qa_box('cpavail.setup') or exists (
    select 1 from public.quiz_attempts q join public.qa_program_settings s on s.key = 'cedar_park_requests' and s.value->>'course_id' = q.course_id::text
    where q.profile_id = auth.uid() and q.passed)), false)
$$;
