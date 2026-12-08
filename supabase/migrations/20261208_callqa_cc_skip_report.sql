-- ============================================================
-- Card capture report: leave out calls the AI flagged as warranty,
-- tech follow-up or commercial (issue #136). Run AFTER 20261208_callqa_cc_skip.sql.
--
-- callqa_cc_capture_report() lives only in the database (it is not in this
-- repo), so instead of retyping it this takes its current definition and
-- points it at public.callqa_cc_reviews (the same reviews minus the flagged
-- ones) wherever it reads public.ai_qa_reviews. Nothing else in the function
-- changes. The app's Bookings & Card page and the 7 AM client email both use
-- this function, so they stay in step.
--
-- If the function doesn't read ai_qa_reviews directly this stops with an error
-- and changes nothing — then the filter "cc_skip_reason is null" has to be
-- added by hand where it picks its calls.
--
-- Note: callqa_cc_reviews is "select *" frozen at creation time. If a column is
-- added to ai_qa_reviews later and this report starts using it, re-run the
-- create view line in 20261208_callqa_cc_skip.sql.
-- ============================================================
do $$
declare
  f record;
  src text;
  patched text;
  n int := 0;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.proname = 'callqa_cc_capture_report'
  loop
    src := pg_get_functiondef(f.oid);
    -- Already pointed at the view? Leave it.
    if src ~ 'callqa_cc_reviews' then n := n + 1; continue; end if;
    patched := regexp_replace(src, '(public\.)?\mai_qa_reviews\M', 'public.callqa_cc_reviews', 'g');
    if patched = src then
      raise exception 'callqa_cc_capture_report does not read ai_qa_reviews directly — add "cc_skip_reason is null" to it by hand';
    end if;
    execute patched;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'callqa_cc_capture_report was not found'; end if;
end $$;
