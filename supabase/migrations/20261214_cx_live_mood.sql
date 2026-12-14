-- Live sentiment on the Supervisor page (Becky 12/14, Rob's requirement 105).
-- No new AI calls: cx-transcript already scores sentiment (-1..1) with each live-assist pass.
-- This keeps a short history per call (for the trend and the pop-out timeline) and adds
-- mood words + trend to cx_live_calls, plus a detail RPC that only runs while a supervisor has a call open.

alter table public.cx_interactions add column if not exists mood_log jsonb not null default '[]'::jsonb;

create or replace function public.cx_mood_word(s numeric)
returns text language sql immutable as $$
  select case when s is null then null
              when s <= -0.5 then 'Upset'
              when s < -0.15 then 'Tense'
              when s < 0.3 then 'Neutral'
              else 'Calm' end
$$;

-- Appends {t: seconds into the call, s: sentiment} whenever sentiment changes on a live call. Keeps the last 80.
create or replace function public.trg_cx_mood_log()
returns trigger language plpgsql as $$
begin
  if new.sentiment is not null and new.sentiment is distinct from old.sentiment
     and new.status in ('connected', 'held') then
    new.mood_log := (
      select coalesce(jsonb_agg(e order by ord), '[]'::jsonb) from (
        select e, ord from jsonb_array_elements(coalesce(old.mood_log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
          't', greatest(0, extract(epoch from now() - coalesce(new.answered_at, new.created_at))::int),
          's', round(new.sentiment, 2)))) with ordinality as x(e, ord)
        order by ord desc limit 80
      ) k);
  end if;
  return new;
end $$;

drop trigger if exists cx_mood_log on public.cx_interactions;
create trigger cx_mood_log before update of sentiment on public.cx_interactions
  for each row execute function public.trg_cx_mood_log();

-- Trend: now vs. about 45 seconds ago.
create or replace function public.cx_mood_trend(log jsonb, cur numeric, at_secs int)
returns text language sql immutable as $$
  with p as (
    select (e->>'s')::numeric s from jsonb_array_elements(coalesce(log, '[]'::jsonb)) e
    where (e->>'t')::int <= at_secs - 45 order by (e->>'t')::int desc limit 1)
  select case when cur is null or (select s from p) is null then 'steady'
              when cur - (select s from p) >= 0.2 then 'better'
              when cur - (select s from p) <= -0.2 then 'worse'
              else 'steady' end
$$;

create or replace function public.cx_live_calls(p_client uuid default null::uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $function$
select public._fence_need(p_client); -- fence 12/3

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id, 'direction', i.direction, 'status', i.status, 'brand', i.brand, 'location', i.location, 'queue', i.queue,
    'customer', coalesce(i.customer_name, 'Caller ' || right(coalesce(i.customer_phone,''),4)),
    'agent', (select full_name from profiles where id = i.agent_id), 'agent_id', i.agent_id,
    'line', (select name from inbound_lines where id = i.line_id), 'campaign', (select name from dial_campaigns where id = i.campaign_id),
    'since', coalesce(i.answered_at, i.queued_at, i.created_at), 'wait_secs', extract(epoch from now() - coalesce(i.queued_at, i.created_at))::int,
    'on_hold', i.hold_started_at is not null, 'needs_help', i.needs_help, 'sentiment', i.sentiment, 'recording_paused', i.recording_paused,
    'mood', public.cx_mood_word(i.sentiment),
    'trend', public.cx_mood_trend(i.mood_log, i.sentiment, extract(epoch from now() - coalesce(i.answered_at, i.created_at))::int),
    'transcribing', i.transcribing,
    'at_risk', i.pending->'at_risk',
    'last_line', (select t.speaker || ': ' || t.text from cx_transcript t where t.interaction_id = i.id order by t.id desc limit 1),
    'last_customer', (select t.text from cx_transcript t where t.interaction_id = i.id and t.speaker = 'customer' and t.final order by t.id desc limit 1),
    'alert', (select a.payload->>'text' from cx_assist a where a.interaction_id = i.id and a.kind = 'alert' order by a.id desc limit 1),
    'monitors', (select count(*) from cx_participants p where p.interaction_id = i.id and p.kind = 'supervisor' and p.left_at is null)
  ) order by i.needs_help desc, (i.pending ? 'at_risk') desc, coalesce(i.sentiment, 0), i.created_at), '[]'::jsonb)
  from public.cx_scope_rows(p_client) i
  where i.status in ('queued','ringing','connected','held') and i.created_at > now() - interval '8 hours'
$function$;

-- Pop-out detail for one live call. Same scope as cx_live_calls.
create or replace function public.cx_live_call_detail(p_id uuid, p_client uuid default null::uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $function$
select public._fence_need(p_client);
  select jsonb_build_object(
    'id', i.id, 'status', i.status, 'mood', public.cx_mood_word(i.sentiment), 'sentiment', i.sentiment,
    'secs', extract(epoch from now() - coalesce(i.answered_at, i.created_at))::int,
    'mood_log', i.mood_log, 'recording_paused', i.recording_paused,
    'lines', (select coalesce(jsonb_agg(x order by x.id), '[]'::jsonb) from (
        select t.id, t.speaker, t.text from cx_transcript t where t.interaction_id = i.id and t.final order by t.id desc limit 10) x),
    'next', (select coalesce(nullif(a.payload->>'next', ''), a.payload->'play'->>'line') from cx_assist a
               where a.interaction_id = i.id and a.kind = 'assist' order by a.id desc limit 1),
    'alert', (select a.payload->>'text' from cx_assist a where a.interaction_id = i.id and a.kind = 'alert' order by a.id desc limit 1))
  from public.cx_scope_rows(p_client) i
  where i.id = p_id
$function$;

grant execute on function public.cx_live_call_detail(uuid, uuid) to authenticated;
