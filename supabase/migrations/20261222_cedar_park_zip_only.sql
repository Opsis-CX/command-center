-- Cedar Park availability: agents enter only a zip (Becky 12/22). One saved lookup per zip, holding today's AM and PM residential status.
create or replace function public.cp_avail_log(p_zip text, p_type text default null, p_day date default null, p_slot text default null)
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare v_state jsonb; z public.cp_avail_zips; v_today date := (now() at time zone 'America/Chicago')::date; v_status text; v bigint;
begin
  if not public.qa_box('cpavail.setup') then raise exception 'You do not have access to Cedar Park availability.' using errcode = '42501'; end if;
  if p_zip is null or p_zip !~ '^[0-9]{5}$' then raise exception 'Enter a 5-digit zip.'; end if;
  v_state := public._cp_avail_state();
  select * into z from public.cp_avail_zips where zip = p_zip;
  if z.zip is null then v_status := 'ZIP NOT FOUND';
  else
    if v_state->>'state' in ('none','old_day') then raise exception 'The dispatch rules are not loaded for today.'; end if;
    select 'AM ' || a.status || ' / PM ' || p.status into v_status
      from public._cp_avail_status(z.zip, z.territory, 'Residential', v_today, 'AM') a, public._cp_avail_status(z.zip, z.territory, 'Residential', v_today, 'PM') p;
  end if;
  insert into public.cp_avail_lookups (profile_id, zip, territory, job_type, day, status, data_loaded_at)
  values (auth.uid(), p_zip, z.territory, case when z.zip is not null then 'Residential' end, v_today, v_status, (v_state->>'loaded_at')::timestamptz)
  returning id into v;
  return v;
end $$;
