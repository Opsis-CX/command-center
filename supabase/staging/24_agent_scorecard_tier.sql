-- ============================================================
-- AGENTS SEE THE SAME SCORECARD TIER AS ADMINS (2026-12-08, issue #135). Run after 23.
-- Problem: an agent looking at their own scorecard read sc_scorecard as themselves. The view only shows an agent
-- their own row (can_view_all_scorecards()), so the team ranking was worked out over that one row: every agent came
-- out #1 → "Top Performer", while admins (who see everyone) saw the real tier — e.g. Emily Rock = High Performer.
-- Fix:
--  1. can_view_all_scorecards() also says yes while the transaction-only setting cc.sc_rank_all = 'on'.
--     Only server-side code can set that (the app can't), so nothing changes for anyone browsing the view.
--     The original check is kept, unchanged, as can_view_all_scorecards_base().
--  2. my_scorecard_tier(): the signed-in person's OWN rank and tier, ranked against the whole team (turns the
--     setting on just for this one read). It never returns anyone else's row.
-- The app falls back to the old numbers if this hasn't been run yet.
-- ============================================================
do $$ declare d text; begin
  if to_regprocedure('public.can_view_all_scorecards()') is null then
    raise exception 'public.can_view_all_scorecards() not found — check how sc_scorecard limits agents to their own row';
  end if;
  if to_regprocedure('public.can_view_all_scorecards_base()') is null then
    d := pg_get_functiondef('public.can_view_all_scorecards()'::regprocedure);
    d := regexp_replace(d, 'public\.can_view_all_scorecards\(\)', 'public.can_view_all_scorecards_base()');
    if position('can_view_all_scorecards_base()' in d) = 0 then raise exception 'could not copy can_view_all_scorecards()'; end if;
    execute d;
  end if;
end $$;

create or replace function public.can_view_all_scorecards() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(current_setting('cc.sc_rank_all', true), '') = 'on' or coalesce(public.can_view_all_scorecards_base(), false)
$$;

create or replace function public.my_scorecard_tier()
returns table(agent_rank integer, performance_tier text)
language plpgsql volatile security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then return; end if;
  perform set_config('cc.sc_rank_all', 'on', true);
  return query select s.agent_rank::int, s.performance_tier::text from public.sc_scorecard s where s.profile_id = auth.uid() limit 1;
  perform set_config('cc.sc_rank_all', '', true);
end $$;
revoke all on function public.my_scorecard_tier() from public, anon;
grant execute on function public.my_scorecard_tier() to authenticated;

-- Check after running (as an admin in the SQL editor): Emily Rock and Chrisnel Merasse's admin tier/rank.
-- Then sign in as each of them (or "view as") — My scorecard / Service Performance Scorecard should show the same.
--   select agent_name, agent_rank, performance_tier from public.sc_scorecard
--   where agent_name in ('Emily Rock', 'Chrisnel Merasse');
