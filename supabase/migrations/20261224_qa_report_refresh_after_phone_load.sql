-- Brand summaries (qa_brand_dash) include LightSpeed phone stats but were saved at 2:40 AM, before the ~9:40 AM phone load (Becky 12/24).
-- Every 10 min: if phone data loaded after a copy was saved, drop that copy and rebuild the common ranges for the usual viewers.
create or replace function public.qa_report_refresh_after_phone() returns integer language plpgsql security definer set search_path to 'public' as $$
declare v_load timestamptz; n int; t date := (now() at time zone 'America/New_York')::date; gc uuid := 'c7c50cda-92a6-4665-baa3-3e207f853326'; u uuid; d int;
begin
  select max(loaded_at) into v_load from ls_cdr_hour;
  -- wait 2 min so the hourly and agent files are both in
  if v_load is null or v_load > now() - interval '2 minutes' then return 0; end if;
  delete from qa_report_cache where fn = 'brand_dash' and made_at < v_load;
  get diagnostics n = row_count;
  if n = 0 then return 0; end if;
  foreach u in array array['998fb347-4c51-483a-93ba-63ca29ce2d88'::uuid, '2825c623-847e-4747-9234-ee5579f1afcb'::uuid] loop
    foreach d in array array[7, 30, 90] loop perform public.qa_report_warm(u, gc, t - d, t - 1); end loop;
  end loop;
  return n;
end $$;
revoke all on function public.qa_report_refresh_after_phone() from public, anon, authenticated;
select cron.schedule('qa-report-refresh-after-phone', '4-59/10 * * * *', $c$set statement_timeout='0'; select public.qa_report_refresh_after_phone();$c$);
