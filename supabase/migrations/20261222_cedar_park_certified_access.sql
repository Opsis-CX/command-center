-- Becky 12/22: agents get the Cedar Park form one by one, when they pass the Cedar Park certification.
-- The course is qa_program_settings.cedar_park_requests.course_id. Passing its quiz is what counts; nothing is granted by hand.
set local lock_timeout = '3s';
create function public.cp_form_ok() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(auth.uid() is not null and (public.qa_box('cpavail.setup') or exists (
    select 1 from public.quiz_attempts q join public.qa_program_settings s on s.key = 'cedar_park_requests' and s.value->>'course_id' = q.course_id::text
    where q.profile_id = auth.uid() and q.passed)), false)
$$;
revoke all on function public.cp_form_ok() from public, anon;
grant execute on function public.cp_form_ok() to authenticated, service_role;

update public.qa_program_settings set value = value || '{"course_id":"c891279b-f762-42a9-a59a-d0e78e0e50c6"}', updated_at = now() where key = 'cedar_park_requests';

-- The form's own functions now ask cp_form_ok(). Seeing everyone's requests and activity still needs the boxes.
do $do$
declare f text; d text; n text;
begin
  foreach f in array array['cp_avail_lookup(text,text,date)','cp_avail_log(text,text,date,text)','cp_request_save(uuid,jsonb)','cp_request_live()','cp_request_can_send(bigint)'] loop
    d := pg_get_functiondef(('public.' || f)::regprocedure);
    n := replace(d, $q$public.qa_box('cpavail.setup')$q$, 'public.cp_form_ok()');
    if n = d then raise exception 'No access check found in %', f; end if;
    execute n;
  end loop;
end $do$;
