-- AI next-best-contact (Rob's requirement #22, Becky 12/14). No AI model: a priority score from the campaign's own data.
-- Smart order is ON by default for every campaign (dial_campaigns.scheduling->>'order' = 'oldest' turns it off).
-- Callbacks people asked for and the campaign's own priority still come first; the score only reorders within a priority.

-- Answer rate by local hour for a campaign, last 30 days: {"overall": r, "n": n, "h": {"9": r, ...}}
create or replace function public.dialer_hour_rates(p_campaign uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  with a as (
    select extract(hour from a.started_at at time zone coalesce(q.customer_tz, c.timezone, 'America/New_York'))::int h,
           (coalesce(a.talk_seconds, 0) >= 20) ok
    from dial_attempts a join dial_campaigns c on c.id = a.campaign_id left join dial_queue q on q.id = a.queue_id
    where a.campaign_id = p_campaign and a.started_at > now() - interval '30 days')
  select jsonb_build_object('n', (select count(*) from a), 'overall', (select avg(case when ok then 1 else 0 end) from a),
    'h', coalesce((select jsonb_object_agg(h, r) from (select h, avg(case when ok then 1 else 0 end) r from a group by h having count(*) >= 5) x), '{}'::jsonb))
$$;

-- Score one contact: {"score": 0-100, "reasons": [...], "channel": "call"|"text", "best_time": "..."}
create or replace function public.dialer_lead_score(p_queue uuid, p_rates jsonb default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare q dial_queue; c dial_campaigns; tz text; age_min numeric; txt text; s int := 0; rs text[] := '{}';
        rates jsonb; hr int; r_now numeric; r_all numeric; adj int; best_h int; ch text := 'call'; bt text := 'Now';
begin
  select * into q from dial_queue where id = p_queue;
  if q.id is null then return null; end if;
  select * into c from dial_campaigns where id = q.campaign_id;
  tz := coalesce(q.customer_tz, c.timezone, 'America/New_York');
  age_min := extract(epoch from now() - q.created_at) / 60;
  if age_min < 30 then s := s + 40; rs := rs || 'New lead, under 30 min old'::text;
  elsif age_min < 120 then s := s + 30; rs := rs || 'Came in under 2 hours ago'::text;
  elsif age_min < 1440 then s := s + 20; rs := rs || 'Came in today'::text;
  elsif age_min < 4320 then s := s + 10; end if;

  txt := lower(coalesce(q.reason, '') || ' ' || coalesce(q.data::text, ''));
  if txt ~ '(new door|install|replacement|quote|estimate|entry door)' then s := s + 20; rs := rs || 'New door / install (higher value)'::text;
  elsif txt ~ '(repair|spring|opener|broken|off track|cable|service)' then s := s + 12; rs := rs || 'Repair'::text;
  else s := s + 5; end if;

  s := s + greatest(0, 20 - 6 * coalesce(q.attempts, 0));
  rs := rs || (case when coalesce(q.attempts, 0) = 0 then '1st try' else q.attempts || ' tries so far' end);

  rates := coalesce(p_rates, public.dialer_hour_rates(q.campaign_id));
  hr := extract(hour from now() at time zone tz)::int;
  r_all := nullif((rates->>'overall')::numeric, 0);
  r_now := (rates->'h'->>hr::text)::numeric;
  if coalesce((rates->>'n')::int, 0) >= 20 and r_all is not null and r_now is not null then
    adj := greatest(-10, least(15, round(15 * (r_now / r_all - 1))::int));
    s := s + adj;
    if adj >= 4 then rs := rs || ('A good hour to reach them (' || to_char(now() at time zone tz, 'FMHH12:MI AM') || ' their time)')::text;
    elsif adj <= -4 then rs := rs || 'A slow hour for answers'::text; end if;
  end if;
  select (k)::int into best_h from jsonb_each_text(coalesce(rates->'h', '{}'::jsonb)) e(k, v) order by v::numeric desc limit 1;

  if coalesce(q.attempts, 0) >= 3 and coalesce(q.last_disposition, '') in ('no_answer', 'voicemail', 'busy') then
    ch := 'text';
    rs := rs || (q.attempts || ' calls, no answer')::text;
    bt := case when best_h is not null then 'Tomorrow ' || to_char(make_time(best_h, 0, 0), 'FMHH12 AM') else 'Tomorrow' end;
  end if;
  return jsonb_build_object('score', greatest(0, least(100, s)), 'reasons', to_jsonb(rs), 'channel', ch, 'best_time', bt);
end $$;

insert into qa_fn_backup(name, def, saved_at) select 'dialer_next_20261214', pg_get_functiondef('public.dialer_next(uuid)'::regprocedure), now();

-- dialer_next: same contract; smart order picks the highest score among the next 300 eligible contacts.
create or replace function public.dialer_next(p_campaign uuid)
returns table(queue_id uuid, contact_name text, phone_last4 text, reason text, data jsonb, attempts integer, last_disposition text, customer_local_time text, hubspot_contact_id text)
language plpgsql security definer set search_path to 'public' as $function$
declare c public.dial_campaigns; r public.dial_queue; v_rates jsonb; v_smart boolean;
begin
  if not public.qa_box('dialer.outbound') then raise exception 'You need the "Take outbound calls in the Dialer" box.' using errcode = '42501'; end if;
  if not public.can_work_dial_campaign(p_campaign, auth.uid()) then raise exception 'You are not assigned to this campaign'; end if;
  select * into c from public.dial_campaigns where id = p_campaign;
  if c.id is null or c.status <> 'active' then raise exception 'Campaign is not active'; end if;
  v_smart := coalesce(c.scheduling->>'order', 'smart') <> 'oldest';

  update public.dial_queue set status = 'pending', locked_by = null, locked_at = null
   where campaign_id = p_campaign and status = 'in_progress' and locked_at < now() - interval '20 minutes';
  update public.dial_queue set status = 'expired', updated_at = now()
   where campaign_id = p_campaign and status = 'pending' and call_before is not null and call_before <= now();

  select * into r from public.dial_queue
   where campaign_id = p_campaign and status = 'in_progress' and locked_by = auth.uid()
   order by locked_at desc limit 1;

  if r.id is null then
    if v_smart then v_rates := public.dialer_hour_rates(p_campaign); end if;
    select q.* into r from public.dial_queue q
     where q.id in (
       select q2.id from public.dial_queue q2
        where q2.campaign_id = p_campaign and q2.status = 'pending'
          and q2.next_attempt_at <= now() and q2.call_after <= now()
          and (q2.call_before is null or q2.call_before > now())
          and public.dialer_in_hours(c.hours, coalesce(q2.customer_tz, c.timezone))
          and not public.dialer_is_dnc(q2.phone_e164, c.client_id)
          and public.dialer_exclusion(q2, c) is null
          and (not (q2.data ? 'task_id') or exists (select 1 from public.cx_tasks t where t.id = (q2.data->>'task_id')::uuid
                 and t.status in ('open', 'in_progress') and (t.assigned_to is null or t.assigned_to = auth.uid())))
        order by q2.priority desc, q2.next_attempt_at, q2.created_at
        limit case when v_smart then 300 else 1 end)
     order by q.priority desc,
       case when v_smart then (public.dialer_lead_score(q.id, v_rates)->>'score')::int else 0 end desc,
       q.next_attempt_at, q.created_at
     limit 1
     for update skip locked;
    if r.id is null then return; end if;
    update public.dial_queue set status = 'in_progress', locked_by = auth.uid(), locked_at = now(), updated_at = now()
     where id = r.id;
  end if;

  return query select r.id, r.contact_name, right(r.phone_e164, 4), r.reason, r.data, r.attempts, r.last_disposition,
    to_char(now() at time zone coalesce(r.customer_tz, c.timezone), 'FMHH12:MI AM'), r.hubspot_contact_id;
end $function$;

-- Supervisor view: the queue in the order it will be called, with why.
create or replace function public.dialer_queue_ranked(p_campaign uuid, p_limit int default 25)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare c dial_campaigns; v_rates jsonb; v_smart boolean;
begin
  if not public.can_manage_dialer(auth.uid()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into c from dial_campaigns where id = p_campaign;
  if c.id is null then return '[]'::jsonb; end if;
  v_smart := coalesce(c.scheduling->>'order', 'smart') <> 'oldest';
  v_rates := public.dialer_hour_rates(p_campaign);
  return coalesce((select jsonb_agg(jsonb_build_object('n', rn, 'name', contact_name, 'last4', last4, 'reason', reason, 'attempts', attempts,
      'due', due, 'next', next_attempt_at, 'priority', priority, 'best', best) order by rn) from (
    select y.*, row_number() over (order by y.priority desc, case when v_smart then (y.best->>'score')::int else 0 end desc, y.next_attempt_at) rn
    from (select q.contact_name, right(q.phone_e164, 4) last4, left(q.reason, 140) reason, q.attempts, q.priority, q.next_attempt_at,
            (q.next_attempt_at <= now() and q.call_after <= now()) due, public.dialer_lead_score(q.id, v_rates) best
          from dial_queue q where q.campaign_id = p_campaign and q.status = 'pending'
          order by q.priority desc, q.next_attempt_at limit 300) y) z where rn <= greatest(1, least(p_limit, 100))), '[]'::jsonb);
end $$;
grant execute on function public.dialer_queue_ranked(uuid, int) to authenticated;
revoke execute on function public.dialer_hour_rates(uuid), public.dialer_lead_score(uuid, jsonb) from public, anon, authenticated;

-- csr_dialer_next: add contact.best (score, reasons, channel, best_time); nothing else changes
do $do$ declare d text; begin
  select pg_get_functiondef('public.csr_dialer_next(uuid)'::regprocedure) into d;
  insert into qa_fn_backup(name, def, saved_at) values ('csr_dialer_next_20261214', d, now());
  d := replace(d, $r$jsonb_build_object('campaign_id', c.id, 'campaign_kind', c.kind)$r$, $r$jsonb_build_object('campaign_id', c.id, 'campaign_kind', c.kind, 'best', public.dialer_lead_score(r.queue_id))$r$);
  if position('dialer_lead_score' in d) = 0 then raise exception 'csr_dialer_next patch did not apply'; end if;
  execute d;
end $do$;
