-- ============================================================
-- GARAGECO AI QA: free-estimate vs dispatch-fee policy (2026-12-18, issue #151)
-- Asked by Becky Jackson (#Call Center Support Team); investigated by Turri; approved by Brittney Thompson.
-- Safe to run more than once. NOT YET APPLIED — must be run against the database.
--
-- The problem: GarageCo complained (twice in one week) that customers were told they'd get a FREE estimate
-- for repair/service work. The AI call QA never checked for this, so it was not flagged or penalized.
--
-- Corrected policy (shared by Becky Jackson on 2026-12-14):
--   * New garage door ................................. free estimate IS available
--   * Garage door opener .............................. transfer to the brand, no estimate talk
--   * Broken spring ................................... service call, dispatch fee (NOT free)
--   * Repair or service ............................... service call, dispatch fee (NOT free)
--   * Estimate for work on an existing door ........... service call, dispatch fee (NOT free)
--
-- The fix (data only — the scorer reads both of these on every scoring run, no code deploy needed):
--   1. Adds a scored rubric criterion "Estimate / fee policy" (key estimate_policy, 10 pts, N/A allowed) to the
--      GarageCo ('garagedoor') rubric for every client that has one.
--   2. Appends plain-language scoring guidance to the 'garagedoor' campaign that tells the AI to AUTO-FAIL any
--      call where a free estimate is promised for a spring / repair / service / existing-door call, to flag any
--      estimate promise on an opener call, and to name the policy in the coaching note when it's missed.
--
-- HOW TO DEPLOY
--   1. Run this file.
--   2. Check it in the app: Call QA → Rubric → campaign "garagedoor" — the new criterion and guidance show there
--      and can be edited by managers like any other rubric item.
--   3. Optional: Re-score a recent repair/service call to confirm the new check fires.
--   To undo: delete the rubric row with key 'estimate_policy' and remove the guidance block that starts with
--   '[Estimate / fee policy' from the Scoring guidance box (both can be done in the Rubric tab).
-- ============================================================

-- 1) Rubric criterion ----------------------------------------------------------
insert into public.ai_qa_rubric (client_id, campaign, key, label, section, points, allow_na, sort_order, misses)
select c.client_id, 'garagedoor', 'estimate_policy',
       'Estimate / fee policy: free estimate offered only for a NEW garage door; broken spring, repair, service or work on an existing door explained as a service call with a dispatch fee; opener calls transferred to the brand with no estimate promised',
       'solution_pitch', 10, true,
       coalesce((select max(r2.sort_order) from public.ai_qa_rubric r2
                  where r2.client_id = c.client_id and r2.campaign = 'garagedoor'), 0) + 1,
       array[
         'Promised a free estimate on a broken spring call — this is a service call with a dispatch fee',
         'Promised a free estimate on a repair or service call — this is a service call with a dispatch fee',
         'Promised a free estimate for work on an existing door — this is a service call with a dispatch fee',
         'Did not tell the customer about the dispatch fee on a service / repair call',
         'Discussed or promised an estimate on a garage door opener call instead of transferring to the brand',
         'Did not offer the free estimate on a new garage door call'
       ]
from (select distinct client_id from public.ai_qa_rubric where campaign = 'garagedoor') c
where not exists (
  select 1 from public.ai_qa_rubric x
   where x.client_id = c.client_id and x.campaign = 'garagedoor' and x.key = 'estimate_policy'
);

-- 2) Scoring guidance (auto-fail + coaching note) -------------------------------
do $$
declare
  g text := E'[Estimate / fee policy — GarageCo, effective 2026-12-14]\n'
    || E'Decide what the customer is calling about, then check what the CSR told them:\n'
    || E'- NEW garage door: a free estimate is allowed. Offering it is correct.\n'
    || E'- Garage door OPENER: the CSR should transfer the caller to the brand. Promising any kind of estimate is a miss on "Estimate / fee policy".\n'
    || E'- BROKEN SPRING, REPAIR, SERVICE, or an estimate for work on an EXISTING door: this is a service call and a dispatch fee applies. The CSR must NOT promise a free estimate.\n'
    || E'AUTO-FAIL: if the CSR tells the customer they will get a free (no-charge) estimate on a broken spring, repair, service, or existing-door call, set auto_fail = true, score "Estimate / fee policy" as No, and add a risk flag "Promised free estimate on a service call".\n'
    || E'Mark "Estimate / fee policy" N/A only when estimates, fees and the job type never come up on the call.\n'
    || E'COACHING NOTE: whenever this item is missed, the coaching note must start with the policy in plain words, e.g. "Free estimates are only for new garage doors. Broken springs, repairs, service and work on an existing door are service calls with a dispatch fee. Opener calls go straight to the brand." Then say what the CSR said and what they should have said instead.';
begin
  -- existing settings rows for the GarageCo campaign: append once
  update public.ai_qa_settings s
     set scoring_guidance = case when coalesce(btrim(s.scoring_guidance), '') = '' then g
                                 else s.scoring_guidance || E'\n\n' || g end
   where s.campaign = 'garagedoor'
     and coalesce(s.scoring_guidance, '') not like '%[Estimate / fee policy%';

  -- clients with a GarageCo rubric but no settings row yet
  insert into public.ai_qa_settings (client_id, campaign, scoring_guidance)
  select distinct r.client_id, 'garagedoor', g
    from public.ai_qa_rubric r
   where r.campaign = 'garagedoor'
     and not exists (select 1 from public.ai_qa_settings s
                      where s.client_id = r.client_id and s.campaign = 'garagedoor');
end $$;
