-- Campaign cloning (Rob's requirement #40, Becky 12/14): copy a campaign's settings into a new draft campaign.
-- Copies: client, brand, location, kind, mode, caller ID, hours, time zone, attempts/retry rules, scheduling,
-- script, dispositions, recording, engine + Advanced-engine settings. Optionally the agent list.
-- Never copies the queue (contacts), call history, HubSpot intake key or s2l sources. Runs with the caller's own
-- permissions (security invoker), so only people who can create campaigns can clone one.
create or replace function public.dialer_campaign_clone(p_campaign uuid, p_name text default null, p_agents boolean default true)
returns uuid language plpgsql security invoker set search_path to 'public' as $$
declare c dial_campaigns; v_id uuid;
begin
  select * into c from dial_campaigns where id = p_campaign;
  if c.id is null then raise exception 'Campaign not found'; end if;
  insert into dial_campaigns(client_id, name, brand, status, mode, caller_id_number, timezone, hours, max_attempts, retry_minutes,
    progressive_delay_sec, script, dispositions, record_calls, scheduling_mode, scheduling, script_id, is_demo, is_manual,
    location, kind, engine, cx)
  values (c.client_id, coalesce(nullif(trim(p_name), ''), c.name || ' (copy)'), c.brand, 'draft', c.mode, c.caller_id_number, c.timezone,
    c.hours, c.max_attempts, c.retry_minutes, c.progressive_delay_sec, c.script, c.dispositions, c.record_calls, c.scheduling_mode,
    c.scheduling, c.script_id, c.is_demo, false, c.location, c.kind, c.engine, c.cx)
  returning id into v_id;
  if p_agents then
    insert into dial_campaign_agents(campaign_id, profile_id) select v_id, profile_id from dial_campaign_agents where campaign_id = c.id
    on conflict do nothing;
  end if;
  return v_id;
end $$;
revoke execute on function public.dialer_campaign_clone(uuid, text, boolean) from public, anon;
grant execute on function public.dialer_campaign_clone(uuid, text, boolean) to authenticated;
