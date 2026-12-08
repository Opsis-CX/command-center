-- ============================================================
-- Card capture: leave warranty, tech follow-up and commercial calls out
-- (issue #136 — asked by Kerri Denter, approved by Becky Jackson, 2026-12-08)
--
-- CSRs were being measured on "asked for a card" / "card collected" on calls
-- where asking for a card makes no sense (warranty work, follow-ups about a
-- tech visit, commercial accounts). The AI now flags those calls and they are
-- left out of the card ask rate and capture rate.
--
-- 1. ai_qa_reviews.cc_skip_reason — what the AI decided:
--      null            = normal call, counts toward card capture
--      'warranty'      = warranty work / warranty follow-up
--      'tech_followup' = follow-up about a technician visit / work already done
--      'commercial'    = commercial / business account
--    cc_skip_note     = one short sentence saying why (shown in the app)
--    cc_checked_at    = when the AI looked at it (null = not checked yet)
-- 2. public.callqa_cc_reviews — the reviews that still count for card capture.
--    20261208_callqa_cc_skip_report.sql points the card capture report at it.
-- 3. A cron job (every 5 min) runs the callqa-cc-eligibility edge function,
--    which checks newly booked calls (and works back through older ones).
--
-- Deploy order: this file → deploy edge function callqa-cc-eligibility →
-- 20261208_callqa_cc_skip_report.sql.
-- ============================================================

alter table public.ai_qa_reviews
  add column if not exists cc_skip_reason text,
  add column if not exists cc_skip_note   text,
  add column if not exists cc_checked_at  timestamptz;

alter table public.ai_qa_reviews drop constraint if exists ai_qa_reviews_cc_skip_reason_chk;
alter table public.ai_qa_reviews add constraint ai_qa_reviews_cc_skip_reason_chk
  check (cc_skip_reason is null or cc_skip_reason in ('warranty', 'tech_followup', 'commercial'));

-- Speeds up "booked calls the AI hasn't checked yet".
create index if not exists ai_qa_reviews_cc_unchecked_idx
  on public.ai_qa_reviews (created_at desc) where cc_checked_at is null and outcome = 'Booked';

-- Reviews that still count for card capture. security_invoker keeps the same
-- row-level security as ai_qa_reviews for whoever reads it.
create or replace view public.callqa_cc_reviews with (security_invoker = true) as
  select * from public.ai_qa_reviews where cc_skip_reason is null;
grant select on public.callqa_cc_reviews to authenticated, service_role;

-- Cron: check booked calls every 5 minutes (only fires when there is work).
-- Reuses the existing callqa_webhook_secret that the other callqa functions use.
select cron.unschedule('callqa-cc-eligibility') where exists (select 1 from cron.job where jobname = 'callqa-cc-eligibility');
select cron.schedule('callqa-cc-eligibility', '*/5 * * * *', $cron$
  select net.http_post(
    url := 'https://dqvuviyqrcrgapmxkoyx.supabase.co/functions/v1/callqa-cc-eligibility',
    headers := jsonb_build_object('Content-Type','application/json',
      'x-callqa-secret', (select value from public.integration_secrets where key = 'callqa_webhook_secret')),
    body := '{"limit": 40}'::jsonb, timeout_milliseconds := 140000)
  where exists (select 1 from public.ai_qa_reviews where cc_checked_at is null and outcome = 'Booked');
$cron$);
