-- Weekly quality page for GMs / brand leaders (Rob, AI QA Sync 12/23). PREVIEW: only Becky can open it.
-- Headline numbers, steps, reasons and weekly trend come from qa_pv_focus and qa_portal_cardcap, so they match the rest of the portal.
create or replace function public.quality_page_ok() returns boolean language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null and auth.uid() = '2825c623-847e-4747-9234-ee5579f1afcb'::uuid
$$;
revoke all on function public.quality_page_ok() from public, anon;
grant execute on function public.quality_page_ok() to authenticated;

create or replace function public.qa_quality_page(p_client uuid, p_brand text, p_start date, p_end date) returns jsonb
language plpgsql volatile security definer set search_path to 'public' set statement_timeout to '60s' as $$
declare v_ps date := p_start - (p_end - p_start + 1); v_pe date := p_start - 1; f jsonb; cc jsonb; ccp jsonb; calls jsonb;
begin
  if not public.quality_page_ok() then raise exception 'This page isn''t open to you yet.' using errcode = '42501'; end if;
  perform public._fence_need(p_client);
  if not public.qa_client_access(p_client) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_brand is null or p_end < p_start or p_end - p_start > 31 then raise exception 'Pick one brand and a week.'; end if;
  f := public.qa_pv_focus(p_client, p_start, p_end, p_brand);
  cc := public.qa_portal_cardcap(p_client, p_start, p_end, array[p_brand]) -> 'by_agent';
  ccp := public.qa_portal_cardcap(p_client, v_ps, v_pe, array[p_brand]) -> 'by_agent';
  with base as (
    select f.*, f.call_date >= p_start as cur from ai_qa_fact f
    where f.client_id = p_client and f.brand = p_brand and f.campaign = 'garagedoor' and f.source is distinct from 'five9' and not f.excluded
      and (f.call_class is null or f.call_class = 'conversation') and not coalesce(f.is_ai, false)
      and f.agent is not null and f.agent <> 'Unknown' and f.call_date between v_ps and p_end),
  st as (select agent, k, count(*) filter (where cur) n, sum(y) filter (where cur) y, count(*) filter (where not cur) pn, sum(y) filter (where not cur) py
    from base cross join lateral (select unnest(step_yes) k, 1 y union all select unnest(step_no), 0) x where scored group by 1, 2),
  ag as (select agent, count(*) filter (where not cur and booked) pbooked, count(*) filter (where not cur and decided) pdecided from base group by 1),
  pick as (
    select b.*, r.summary, r.revenue_tip, r.coaching_note, c.customer_name, case when b.booked then 'best' else 'missed' end kind,
      row_number() over (partition by b.booked, b.agent order by case when b.booked then -b.score_pct else b.score_pct end, b.duration_seconds desc) rn
    from base b join ai_qa_reviews r on r.id = b.review_id join ai_qa_calls c on c.id = b.call_id
    where b.cur and b.scored and b.opportunity and b.duration_seconds >= 60 and (b.booked or (b.outcome = 'Not Booked' and b.winnable and r.revenue_tip is not null
      and coalesce(b.not_booked_reason, '') not ilike 'Call ended before%'))),
  lim as (select *, row_number() over (partition by kind order by case when booked then -score_pct else score_pct end, rn, duration_seconds desc) rk from pick where rn <= 2)
  select jsonb_build_object(
    'agent_steps', coalesce((select jsonb_agg(jsonb_build_object('agent', agent, 'key', k, 'n', coalesce(n, 0), 'y', coalesce(y, 0), 'pn', coalesce(pn, 0), 'py', coalesce(py, 0))) from st), '[]'::jsonb),
    'agent_prev', coalesce((select jsonb_agg(to_jsonb(ag)) from ag), '[]'::jsonb),
    'calls', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'id', review_id, 'agent', agent, 'date', call_date, 'score', score_pct, 'reason', not_booked_reason, 'job', job_type,
        'summary', public.qa_pv_scrub(summary, customer_name), 'tip', public.qa_pv_scrub(coalesce(revenue_tip, coaching_note), customer_name)) order by kind, rk) from lim where rk <= 4), '[]'::jsonb)) into calls;
  return calls || jsonb_build_object('window', f->'window', 'kpis', f->'kpis', 'steps', f->'steps', 'agents', f->'agents', 'reasons', f->'reasons', 'objections', f->'objections', 'topics', f->'topics',
    'weekly', f->'weekly', 'card', coalesce(cc, '[]'::jsonb), 'card_prev', coalesce(ccp, '[]'::jsonb));
end $$;
revoke all on function public.qa_quality_page(uuid, text, date, date) from public, anon;
grant execute on function public.qa_quality_page(uuid, text, date, date) to authenticated;
