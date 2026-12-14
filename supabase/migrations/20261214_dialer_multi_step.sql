-- 12/14/2026 (Rob #46): multi-step campaigns. A dial-by-dial plan (scheduling_mode = 'cadence') can now mix
-- call, text and email steps. Becky: SalesMsg API not yet (text = CSR sends it in SalesMsg), email goes through
-- HubSpot for now (CSR sends it there), and "AI calls first if no CSR picks the lead up" is a switch per campaign
-- (scheduling.ai_overflow), off by default and only usable for brands set up on AI Speed to Lead.
-- Step row: { day, when, hours?, mins?, vm, channel: 'call'|'text'|'email', text?, subject? }  (channel missing = call)

create table if not exists public.dial_step_events (
  id uuid primary key default gen_random_uuid(),
  queue_id uuid not null references public.dial_queue(id) on delete cascade,
  campaign_id uuid references public.dial_campaigns(id) on delete set null,
  step_no int not null,
  channel text not null check (channel in ('text','email')),
  result text not null check (result in ('sent','skipped','replied')),
  note text,
  by_profile uuid default auth.uid(),
  at timestamptz not null default now()
);
create index if not exists dial_step_events_queue on public.dial_step_events(queue_id, at);
alter table public.dial_step_events enable row level security;
drop policy if exists dial_step_events_read on public.dial_step_events;
create policy dial_step_events_read on public.dial_step_events for select to authenticated
  using (by_profile = auth.uid() or public.can_manage_dialer(auth.uid()));

-- What the next step is (merged into the contact by csr_dialer_next).
insert into public.qa_fn_backup(name, saved_at, def)
select 'dialer_cadence_hint_20261214', now(), pg_get_functiondef('public.dialer_cadence_hint'::regproc);
create or replace function public.dialer_cadence_hint(p_campaign uuid, p_attempts integer)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select case when d.scheduling_mode = 'cadence' and jsonb_typeof(d.scheduling->'cadence') = 'array'
              and d.scheduling->'cadence'->coalesce(p_attempts,0) is not null then
    jsonb_build_object('dial_no', coalesce(p_attempts,0) + 1, 'dial_total', jsonb_array_length(d.scheduling->'cadence'),
      'voicemail', coalesce(d.scheduling->'cadence'->coalesce(p_attempts,0)->>'vm', 'none'),
      'channel', case when d.scheduling->'cadence'->coalesce(p_attempts,0)->>'channel' in ('text','email')
                      then d.scheduling->'cadence'->coalesce(p_attempts,0)->>'channel' else 'call' end,
      'step_text', d.scheduling->'cadence'->coalesce(p_attempts,0)->>'text',
      'step_subject', d.scheduling->'cadence'->coalesce(p_attempts,0)->>'subject')
  else '{}'::jsonb end
  from dial_campaigns d where d.id = p_campaign
$$;

-- Timing: new "after_minutes" option, and text/email steps count as the last touch.
do $$
declare v text;
begin
  v := pg_get_functiondef('public.dialer_cadence_next'::regproc);
  insert into public.qa_fn_backup(name, saved_at, def) values ('dialer_cadence_next_20261214', now(), v);
  v := replace(v,
    'select min((a.started_at at time zone tz)::date), max(a.started_at) into v_first, v_last from dial_attempts a where a.queue_id = q.id;',
    'select min((a.started_at at time zone tz)::date), max(a.started_at) into v_first, v_last from dial_attempts a where a.queue_id = q.id;
  select least(v_first, min((e.at at time zone tz)::date)), greatest(v_last, max(e.at)) into v_first, v_last from dial_step_events e where e.queue_id = q.id;');
  v := replace(v,
    '  -- start at the later of',
    '  if v_when = ''after_minutes'' then
    v_earliest := greatest(now(), coalesce(v_last, now()) + make_interval(mins => greatest(coalesce((spec->>''mins'')::int, 5), 1)));
  end if;
  -- start at the later of');
  v := replace(v,
    '  v_slot := date_trunc(''hour'', v_slot) + make_interval(mins => (ceil(extract(minute from v_slot) / 15.0) * 15)::int);',
    '  if v_when not in (''asap'', ''after_minutes'') then
    v_slot := date_trunc(''hour'', v_slot) + make_interval(mins => (ceil(extract(minute from v_slot) / 15.0) * 15)::int);
  end if;');
  if v not like '%after_minutes%' or v not like '%dial_step_events%' or v not like '%not in (''asap''%' then raise exception 'dialer_cadence_next patch did not apply'; end if;
  execute v;
end $$;

-- The CSR doing a text/email step can see the phone and email (logged like on a call).
do $$
declare v text;
begin
  v := pg_get_functiondef('public.call_contact_info'::regproc);
  insert into public.qa_fn_backup(name, saved_at, def) values ('call_contact_info_20261214', now(), v);
  v := replace(v,
    'and a.started_at > now() - interval ''60 minutes'')) then',
    'and a.started_at > now() - interval ''60 minutes'')
            or (q.locked_by = auth.uid() and q.status = ''in_progress''
                and coalesce(public.dialer_cadence_hint(q.campaign_id, q.attempts)->>''channel'', ''call'') in (''text'', ''email''))) then');
  if v not like '%dialer_cadence_hint%' then raise exception 'call_contact_info patch did not apply'; end if;
  execute v;
end $$;

-- CSR finished a text or email step: Sent / Skipped (move on) or They replied (steps stop).
create or replace function public.dialer_step_done(p_queue uuid, p_result text, p_note text default null)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare q dial_queue; c dial_campaigns; h jsonb; v_total int; v_next timestamptz; v_status text; v_label text;
begin
  if p_result not in ('sent','skipped','replied') then raise exception 'Unknown result'; end if;
  select * into q from dial_queue where id = p_queue for update;
  if q.id is null then raise exception 'Contact not found'; end if;
  if q.locked_by is distinct from auth.uid() or q.status <> 'in_progress' then raise exception 'This contact is not assigned to you'; end if;
  select * into c from dial_campaigns where id = q.campaign_id;
  h := public.dialer_cadence_hint(c.id, q.attempts);
  if coalesce(h->>'channel','call') not in ('text','email') then raise exception 'This step is a call'; end if;

  insert into dial_step_events(queue_id, campaign_id, step_no, channel, result, note)
  values (q.id, c.id, coalesce(q.attempts,0) + 1, h->>'channel', p_result, left(p_note, 2000));

  v_label := case h->>'channel' when 'text' then 'Text' else 'Email' end ||
             case p_result when 'sent' then ' sent' when 'skipped' then ' skipped' else ': they replied' end;
  v_total := jsonb_array_length(c.scheduling->'cadence');
  update dial_queue set attempts = coalesce(attempts,0) + 1, last_attempt_at = now(), last_disposition = v_label where id = q.id;

  if p_result = 'replied' then v_status := 'done'; v_next := q.next_attempt_at;
  elsif coalesce(q.attempts,0) + 1 >= v_total then v_status := 'max_attempts'; v_next := q.next_attempt_at;
  else v_status := 'pending'; v_next := public.dialer_cadence_next(q.id);
  end if;
  update dial_queue set status = v_status, next_attempt_at = v_next, locked_by = null, locked_at = null, updated_at = now() where id = q.id;
  return jsonb_build_object('ok', true, 'status', v_status, 'next_attempt_at', v_next);
end $$;
revoke all on function public.dialer_step_done(uuid, text, text) from public, anon;
grant execute on function public.dialer_step_done(uuid, text, text) to authenticated;

-- Is AI Speed to Lead set up (on + consent) for this brand? Drives the campaign switch.
create or replace function public.dialer_ai_ready(p_brand text)
 returns boolean language sql stable security definer set search_path to 'public'
as $$ select exists (select 1 from s2l_ai_settings s where s.brand = p_brand and s.enabled and s.consent_ok) $$;
grant execute on function public.dialer_ai_ready(text) to authenticated;

-- AI first call when no CSR picked a new lead up in time (default 60 s). Hands the lead to s2l-ai, which holds the
-- queue entry while it calls and gives it back to the CSRs (with its summary) if it doesn't book.
create or replace function public.dialer_ai_overflow_sweep()
 returns int language plpgsql security definer set search_path to 'public'
as $$
declare r record; v_lead uuid; n int := 0;
begin
  for r in
    select q.id, q.campaign_id, q.contact_name, q.phone_e164, q.reason, q.data, q.state, c.client_id, c.brand
      from dial_queue q join dial_campaigns c on c.id = q.campaign_id
     where c.status = 'active' and c.scheduling_mode = 'cadence'
       and coalesce((c.scheduling->>'ai_overflow')::boolean, false)
       and q.status = 'pending' and q.locked_by is null and coalesce(q.attempts, 0) = 0
       and q.created_at < now() - make_interval(secs => least(greatest(coalesce((c.scheduling->>'ai_after_secs')::int, 60), 15), 600))
       and q.created_at > now() - interval '30 minutes'
       and not (coalesce(q.data, '{}'::jsonb) ? 'ai_overflow_at') and not (coalesce(q.data, '{}'::jsonb) ? 's2l_lead_id')
       and exists (select 1 from s2l_ai_settings s where s.brand = c.brand and s.enabled and s.consent_ok)
       and not public.dialer_is_dnc(q.phone_e164, c.client_id)
     order by q.created_at limit 10
     for update of q skip locked
  loop
    insert into s2l_leads(client_id, brand, source, name, phone_e164, email, city, state, zip, service, message, received_at, status, dial_queue_id, ai_first, is_test, raw)
    values (r.client_id, r.brand, 'dialer', r.contact_name, r.phone_e164, r.data->>'email', r.data->>'city',
            coalesce(r.state, r.data->>'state'), coalesce(r.data->>'zip', r.data->>'zip_code'), left(coalesce(r.reason, r.data->>'service'), 120),
            left(r.data->>'message', 500), now(), 'queued', r.id, false, false,
            jsonb_build_object('from', 'campaign_ai_overflow', 'campaign_id', r.campaign_id))
    returning id into v_lead;
    update dial_queue set data = coalesce(data, '{}'::jsonb) || jsonb_build_object('ai_overflow_at', now(), 's2l_lead_id', v_lead),
           call_after = greatest(call_after, now() + interval '3 minutes'), updated_at = now()
     where id = r.id;
    perform net.http_post('https://dqvuviyqrcrgapmxkoyx.supabase.co/functions/v1/s2l-ai',
      jsonb_build_object('action', 'lead', 'lead_id', v_lead), '{}'::jsonb,
      jsonb_build_object('Content-Type', 'application/json', 'x-callqa-secret', (select value from integration_secrets where key = 'callqa_webhook_secret')), 30000);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.dialer_ai_overflow_sweep() from public, anon, authenticated;

select cron.schedule('dialer-ai-overflow', '* * * * *', 'select public.dialer_ai_overflow_sweep()');
