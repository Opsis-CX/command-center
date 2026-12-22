-- Cedar Park requests go out by email (Macy 12/22): same-day to Residential Service + dispatch, callbacks to Residential Service.
-- Starts in test mode: every email goes to Becky until mode is 'live'. Morning or afternoon is now asked, since Macy's sheet shows both.
set local lock_timeout = '3s';
alter table public.cp_requests add column sent_to text[], add column sending_at timestamptz;

insert into public.qa_program_settings (key, value) values ('cedar_park_requests', '{"mode":"test","test_to":["rebecca.jackson@garagecoholdings.com"],"same_day":["residentialservice@cedarparkgaragedoors.com","dispatch@cedarparkgaragedoors.com"],"callback":["residentialservice@cedarparkgaragedoors.com"]}'::jsonb);

create or replace function public.cp_request_save(p_key uuid, p jsonb) returns bigint language plpgsql security definer set search_path to 'public' as $$
declare v bigint; k text; d jsonb := '{}'; v_kind text := p->>'kind'; v_phone text := regexp_replace(coalesce(p->>'phone',''), '\D', '', 'g'); v_keys text[]; v_need text[];
begin
  if not public.qa_box('cpavail.setup') then raise exception 'You do not have access to Cedar Park requests.' using errcode = '42501'; end if;
  if p_key is null or v_kind is null or v_kind not in ('same_day','callback') then raise exception 'Pick Same-day service or Callback.'; end if;
  if length(v_phone) = 11 and left(v_phone, 1) = '1' then v_phone := substr(v_phone, 2); end if;
  if length(v_phone) <> 10 then raise exception 'Enter a 10-digit phone number.'; end if;
  if v_kind = 'same_day' then
    v_keys := array['slot','zip','status','emergency','email','street','city','state','gate','used','more','garage'];
    v_need := array['first_name','last_name','slot','zip','status','email','street','city','state'];
    if coalesce(p->>'slot','') not in ('This morning','This afternoon') then raise exception 'Pick this morning or this afternoon.'; end if;
    if coalesce(p->>'zip','') !~ '^[0-9]{5}$' then raise exception 'Enter a 5-digit zip.'; end if;
    if coalesce(p->>'status','') not in ('Open','Need more calls','Limited','Emergency only','End of day') then raise exception 'That status cannot be booked for today.'; end if;
    if p->>'status' in ('Emergency only','End of day') then v_need := v_need || 'emergency'::text; end if;
    if p->'fees_told' is distinct from 'true'::jsonb then raise exception 'Tell the caller about the fees first.'; end if;
    if jsonb_typeof(p->'issues') is distinct from 'array' or jsonb_array_length(p->'issues') not between 1 and 12 then raise exception 'Pick what is wrong with the door.'; end if;
    d := jsonb_build_object('fees_told', true, 'warranty', coalesce(p->'warranty' = 'true'::jsonb, false),
      'issues', (select jsonb_agg(left(x, 80)) from jsonb_array_elements_text(p->'issues') x));
  else
    v_keys := array['reason','need','best_time','email','used'];
    v_need := array['first_name','last_name','reason','need'];
  end if;
  foreach k in array v_need loop
    if coalesce(btrim(p->>k), '') = '' then raise exception 'Fill in: %.', replace(k, '_', ' '); end if;
  end loop;
  foreach k in array v_keys loop
    if coalesce(btrim(p->>k), '') <> '' then d := d || jsonb_build_object(k, left(btrim(p->>k), 2000)); end if;
  end loop;
  insert into public.cp_requests (client_key, profile_id, kind, day, first_name, last_name, phone, details)
  values (p_key, auth.uid(), v_kind, (now() at time zone 'America/Chicago')::date, left(btrim(p->>'first_name'), 100), left(btrim(p->>'last_name'), 100), v_phone, d)
  on conflict (client_key) do nothing returning id into v;
  if v is null then select id into v from public.cp_requests where client_key = p_key and profile_id = auth.uid(); end if;
  if v is null then raise exception 'That request could not be saved. Start a new one.'; end if;
  return v;
end $$;

create or replace function public.cp_request_list(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.qa_box('cpavail.setup_activity') then raise exception 'You need the "See who looked up what" box.' using errcode = '42501'; end if;
  return (with b as (select * from public.cp_requests
      where at >= (p_from::timestamp at time zone 'America/New_York') and at < ((p_to + 1)::timestamp at time zone 'America/New_York'))
    select jsonb_build_object('total', (select count(*) from b),
      'rows', (select coalesce(jsonb_agg(to_jsonb(r) order by r.at desc), '[]') from (
        select b.id, b.at, b.kind, b.first_name, b.last_name, b.phone, b.details, b.sent_at, b.sent_to, p.full_name as name
        from b left join public.profiles p on p.id = b.profile_id order by b.at desc limit 500) r)));
end $$;

-- true once emails go to Cedar Park, false while testing.
create function public.cp_request_live() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.qa_box('cpavail.setup') and coalesce((select value->>'mode' = 'live' from public.qa_program_settings where key = 'cedar_park_requests'), false)
$$;
create function public.cp_request_can_send(p_id bigint) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.cp_requests where id = p_id and ((profile_id = auth.uid() and public.qa_box('cpavail.setup')) or public.qa_box('cpavail.setup_activity')))
$$;
-- One sender at a time, so a double press can't email twice. A claim left behind by a crash frees itself after 2 minutes.
create function public.cp_request_claim(p_id bigint) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare r public.cp_requests;
begin
  update public.cp_requests set sending_at = now() where id = p_id and sent_at is null and (sending_at is null or sending_at < now() - interval '2 minutes') returning * into r;
  if r.id is not null then return jsonb_build_object('state', 'claimed', 'row', to_jsonb(r), 'by', (select full_name from public.profiles where id = r.profile_id)); end if;
  return jsonb_build_object('state', case when exists (select 1 from public.cp_requests where id = p_id and sent_at is not null) then 'sent' else 'busy' end);
end $$;
revoke all on function public.cp_request_live(), public.cp_request_can_send(bigint), public.cp_request_claim(bigint) from public, anon, authenticated;
grant execute on function public.cp_request_live(), public.cp_request_can_send(bigint) to authenticated, service_role;
grant execute on function public.cp_request_claim(bigint) to service_role;
