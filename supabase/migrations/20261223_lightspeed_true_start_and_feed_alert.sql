-- 12/23: use LightSpeed's own call_start_time when it sends one (late batches were landing on the day they arrived),
-- and tell Becky when a brand's phone stats did not load for yesterday or LightSpeed sent a big batch of late calls.
create index if not exists lightspeed_events_raw_hangup_pid_idx on public.lightspeed_events_raw ((payload->'payload'->>'partner_api_call_id')) where kind = 'hangup_call';
do $$ declare s text := pg_get_functiondef('public.callqa_lightspeed_partner_unbridged(integer)'::regprocedure); n text; begin
  if s like '%rs.st%' then return; end if;
  n := replace(s, 'coalesce(ev.start_seen,', 'coalesce(rs.st, ev.start_seen,');
  n := replace(n, 'left join user_agent_map m on', 'left join lateral (select max((x.payload->''payload''->>''call_start_time'')::timestamptz) st from lightspeed_events_raw x
    where x.kind = ''hangup_call'' and x.payload->''payload''->>''partner_api_call_id'' = ev.partner_api_call_id) rs on true
  left join user_agent_map m on');
  execute n;
end $$;
create or replace function public.ls_feed_check(p_day date default null, p_notify boolean default true) returns text language plpgsql security definer set search_path to 'public' as $$
declare d date := coalesce(p_day, (now() at time zone 'America/New_York')::date - 1); miss text; late text; msg text := '';
begin
  select string_agg(q.brand, ', ' order by q.brand) into miss from (select brand from ai_qa_calls where source = 'lightspeed' and call_date = d and brand is not null group by brand having count(*) >= 20) q
    where not exists (select 1 from ls_cdr_hour h where h.brand = q.brand and h.day = d);
  if miss is not null then msg := format('Phone stats (calls, abandons, time to answer) for %s did not load for: %s.', to_char(d, 'FMMonth FMDD'), miss); end if;
  select string_agg(distinct b.brand, ', ') into late from (select payload->'payload'->>'account_id' acct, floor(extract(epoch from received_at) / 300) w from lightspeed_events_raw
      where kind = 'hangup_call' and received_at >= d::timestamp at time zone 'America/New_York' and received_at < now() group by 1, 2 having count(*) >= 40) x
    join account_brand_map b on b.account_id::text = x.acct;
  if late is not null then msg := trim(msg || format(' LightSpeed sent a large batch of late calls for %s, so some may be on the wrong day.', late)); end if;
  if msg = '' then return 'ok'; end if;
  if p_notify then
    insert into notifications (recipient_id, type, title, body, link) select id, 'system_alert', 'GarageCo portal: LightSpeed data needs a look', msg, '/call-qa'
      from profiles where full_name = 'Becky Jackson' and is_active limit 1;
  end if;
  return msg;
end $$;
revoke all on function public.ls_feed_check(date, boolean) from public, anon, authenticated;
select cron.schedule('ls-feed-check', '50 15 * * *', 'select public.ls_feed_check()');
