-- Sales funnel by date range (Becky 12/14: "bring in what we need to find out the data based on the dates selected").
-- Switchboard builds the lead-by-lead funnel (method lead_v2, same rules as the 12/9 baseline) and sums it per brand and
-- lead-open day (ET). Those daily rows land here; qa_funnel_range adds up whatever dates the portal has selected.
-- Loaded by the weekday scheduled task through qa_funnel_daily_load (service role only). Runbook:
-- claude/garageco-sales-funnel-daily-load-runbook.md
create table if not exists public.qa_funnel_daily (
  client_id uuid not null, brand text not null, day date not null,
  raw_leads int not null default 0, qualified int not null default 0, contacted_120 int not null default 0,
  sales_qualified int not null default 0, sales_set int not null default 0, sales_invoiced int, sales_revenue numeric,
  svc_qualified int not null default 0, svc_set int not null default 0, svc_invoiced int, svc_revenue numeric,
  other_qualified int not null default 0, five9_only int not null default 0, booked_not_reached int not null default 0,
  loaded_at timestamptz not null default now(),
  primary key (client_id, brand, day)
);
alter table public.qa_funnel_daily enable row level security;

-- payload: rows joined by ';' of
--   brand,YYYY-MM-DD,raw,qualified,c120,nd_q,nd_set,nd_inv,nd_rev,svc_q,svc_set,svc_inv,svc_rev,other,five9_only,booked_not_reached
-- Switchboard's "Dans" is stored as "Dan's Doors". PDQ and Dan's have no invoices that can be matched, so theirs stay null.
create or replace function public.qa_funnel_daily_load(p text, p_client uuid default 'c7c50cda-92a6-4665-baa3-3e207f853326')
returns int language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  with r as (select string_to_array(x, ',') a from unnest(string_to_array(p, ';')) x where length(trim(x)) > 0),
  v as (select case a[1] when 'Dans' then 'Dan''s Doors' else a[1] end b, a[2]::date d,
          a[3]::int raw, a[4]::int q, a[5]::int c120, a[6]::int ndq, a[7]::int nds, a[8]::int ndi, a[9]::numeric ndr,
          a[10]::int sq, a[11]::int ss, a[12]::int si, a[13]::numeric sr, a[14]::int oth, a[15]::int f9, a[16]::int bnr from r)
  insert into qa_funnel_daily as t (client_id, brand, day, raw_leads, qualified, contacted_120, sales_qualified, sales_set, sales_invoiced, sales_revenue,
    svc_qualified, svc_set, svc_invoiced, svc_revenue, other_qualified, five9_only, booked_not_reached, loaded_at)
  select p_client, b, d, raw, q, c120, ndq, nds,
    case when b in ('PDQ', 'Dan''s Doors') then null else ndi end, case when b in ('PDQ', 'Dan''s Doors') then null else ndr end,
    sq, ss, case when b in ('PDQ', 'Dan''s Doors') then null else si end, case when b in ('PDQ', 'Dan''s Doors') then null else sr end,
    oth, f9, bnr, now() from v
  on conflict (client_id, brand, day) do update set raw_leads = excluded.raw_leads, qualified = excluded.qualified, contacted_120 = excluded.contacted_120,
    sales_qualified = excluded.sales_qualified, sales_set = excluded.sales_set, sales_invoiced = excluded.sales_invoiced, sales_revenue = excluded.sales_revenue,
    svc_qualified = excluded.svc_qualified, svc_set = excluded.svc_set, svc_invoiced = excluded.svc_invoiced, svc_revenue = excluded.svc_revenue,
    other_qualified = excluded.other_qualified, five9_only = excluded.five9_only, booked_not_reached = excluded.booked_not_reached, loaded_at = now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.qa_funnel_daily_load(text, uuid) from public, anon, authenticated;

-- Same shape as qa_funnel_baseline_get, for any date range (lead-open date, ET). The page and Turri read rows the same way.
create or replace function public.qa_funnel_range(p_client uuid, p_start date, p_end date, p_brands text[] default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare s date := least(p_start, p_end); e date := greatest(p_start, p_end); have_from date; have_to date; loaded timestamptz;
begin
  perform public._fence_need(p_client);
  if not public.qa_client_access(p_client) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select min(day), max(day), max(loaded_at) into have_from, have_to, loaded from qa_funnel_daily where client_id = p_client;
  return jsonb_build_object(
    'periods', jsonb_build_array(jsonb_build_object('start', s, 'end', e)),
    'data_from', have_from, 'data_to', have_to, 'loaded_at', loaded,
    'rows', coalesce((select jsonb_agg(r order by (r->>'raw_leads')::int desc) from (
      select jsonb_build_object('period_start', s, 'period_end', e, 'brand', brand, 'method', 'lead_v2',
        'raw_leads', sum(raw_leads), 'qualified', sum(qualified), 'contacted_120', sum(contacted_120),
        'sales_qualified', sum(sales_qualified), 'sales_set', sum(sales_set), 'sales_invoiced', sum(sales_invoiced), 'sales_revenue', sum(sales_revenue),
        'svc_qualified', sum(svc_qualified), 'svc_set', sum(svc_set), 'svc_invoiced', sum(svc_invoiced), 'svc_revenue', sum(svc_revenue),
        'other_qualified', sum(other_qualified), 'five9_only', sum(five9_only), 'booked_not_reached', sum(booked_not_reached)) r
      from qa_funnel_daily where client_id = p_client and day between s and e
        and (p_brands is null or cardinality(p_brands) = 0 or brand = any(p_brands))
      group by brand) x), '[]'::jsonb),
    'plan', jsonb_build_object('lead_to_qualified', 69.7, 'qualified_to_set', 45));
end $$;
grant execute on function public.qa_funnel_range(uuid, date, date, text[]) to authenticated;
