-- 12/14 (Becky, option B): reached = a scored QA conversation any time in the lead window, OR Five9 contacted, OR a
-- LightSpeed call of 2+ minutes (Switchboard is_contacted_120s). So reached is never below Adam's 120 count.
WITH L AS (
  SELECT opener_event_id id, brand_name b, customer_phone_number_clean ph, master_customer_id mc, window_start_at ws,
    date(window_start_at AT TIME ZONE 'America/New_York') d,
    least(window_start_at + INTERVAL '30' DAY, coalesce(window_end_at, window_start_at + INTERVAL '30' DAY)) we30,
    least(window_start_at + INTERVAL '14' DAY, coalesce(window_end_at, window_start_at + INTERVAL '14' DAY)) we14,
    coalesce(window_end_at, timestamp '2100-01-01 00:00:00 UTC') wend,
    coalesce(five9_is_contacted, false) f9c, coalesce(five9_is_booked, false) f9b, coalesce(is_contacted_120s, false) c120
  FROM {{models.windowed_lead_lifecycle_facts}}
  WHERE date(window_start_at AT TIME ZONE 'America/New_York') BETWEEN date '{START}' AND date '{END}'
    AND brand_name IN ('Cedar Park','Apple','Cheney','Quality','PDQ','Omaha','Dans','Cunningham','TVG','Genson')),
TG AS (
  SELECT evaluation_id,
    max(CASE WHEN tag = 'New Door / Installation Quote' THEN 1 ELSE 0 END) t_nd,
    max(CASE WHEN tag LIKE 'Repair%' OR tag IN ('Maintenance / Tune-up', 'Emergency') THEN 1 ELSE 0 END) t_svc
  FROM {{models.opsis_call_evaluation_tags_base}} WHERE tag_type = 'topic' GROUP BY 1),
E AS (
  SELECT e.brand_name b, c.phone_clean ph, e.call_started_at t,
    CASE WHEN coalesce(e.is_opportunity, false) AND (coalesce(TG.t_nd, 0) = 1 OR lower(coalesce(e.job_type, '')) IN ('new door / install', 'entry doors – sales', 'gates – sales')) THEN 1 ELSE 0 END nd,
    CASE WHEN coalesce(e.is_opportunity, false) AND (coalesce(TG.t_svc, 0) = 1 OR lower(coalesce(e.job_type, '')) IN ('door repair', 'opener repair', 'spring repair', 'maintenance / tune-up', 'entry doors – service', 'gates – service', 'windows – service')) THEN 1 ELSE 0 END svc,
    CASE WHEN e.outcome = 'Booked' THEN 1 ELSE 0 END bk
  FROM {{models.opsis_call_evaluations_output}} e
  JOIN {{models.lightspeed_unioned_calls_facts}} c ON c.call_sk = e.lightspeed_call_sk
  LEFT JOIN TG ON TG.evaluation_id = e.evaluation_id
  WHERE e.call_type = 'conversation' AND coalesce(e.customer_segment, '') <> 'Commercial'
    AND e.call_date_utc >= date_add('day', -2, date '{START}') AND length(c.phone_clean) = 10),
QE AS (
  SELECT L.id, max(1) qa, max(E.nd) nd, max(E.svc) svc, max(E.nd * E.bk) nd_bk, max(E.svc * E.bk) svc_bk
  FROM L JOIN E ON E.b = L.b AND E.ph = L.ph AND L.ph <> '' AND E.t >= L.ws AND E.t < L.wend GROUP BY 1),
AO AS (
  SELECT L.id,
    max(CASE WHEN o.opportunity_class_product_type = 'Install' THEN 1 ELSE 0 END) a_nd,
    max(CASE WHEN o.opportunity_class_product_type = 'Service' THEN 1 ELSE 0 END) a_svc
  FROM L JOIN {{models.acumatica_opportunity_master_customer_facts}} o ON o.master_customer_id = L.mc
  WHERE L.mc IS NOT NULL AND o.opportunity_class_market = 'Residential' AND o.opportunity_stage IN ('Booked', 'Ran', 'Won')
    AND coalesce(o.opportunity_status, '') <> 'Lost' AND o.opportunity_created_at >= L.ws AND o.opportunity_created_at < L.we14
  GROUP BY 1),
AO30 AS (
  SELECT DISTINCT L.id FROM L JOIN {{models.acumatica_opportunity_master_customer_facts}} o ON o.master_customer_id = L.mc
  WHERE L.mc IS NOT NULL AND o.opportunity_class_market = 'Residential' AND o.opportunity_class_product_type = 'Service'
    AND o.opportunity_created_at >= L.ws AND o.opportunity_created_at < L.we30),
SO AS (
  SELECT DISTINCT L.id FROM L JOIN {{models.acumatica_service_order_master_customer_facts}} s ON s.master_customer_id = L.mc
  WHERE L.mc IS NOT NULL AND lower(coalesce(s.service_order_status, '')) <> 'canceled' AND s.service_date >= L.ws AND s.service_date < L.we14),
IV AS (
  SELECT L.id,
    sum(CASE WHEN i.market_type = 'Replacement / Install' THEN i.total_amount ELSE 0 END) inv_nd,
    sum(CASE WHEN i.market_type = 'Service' THEN i.total_amount ELSE 0 END) inv_svc
  FROM L JOIN {{models.azure_invoice_lines_master_customer_facts}} i ON i.master_customer_id = L.mc
  WHERE L.mc IS NOT NULL AND i.is_completed_gl AND i.overall_market = 'residential'
    AND i.invoice_date >= date(L.ws AT TIME ZONE 'America/New_York') AND i.invoice_date < date(L.wend AT TIME ZONE 'America/New_York')
  GROUP BY 1),
P AS (
  SELECT L.b, L.d, L.c120,
    (coalesce(QE.qa, 0) = 1 OR L.f9c OR L.c120) q, coalesce(QE.qa, 0) = 0 AND (L.f9c OR L.c120) f9only,
    CASE WHEN QE.nd = 1 THEN 'nd' WHEN QE.svc = 1 THEN 'svc' WHEN AO.a_nd = 1 THEN 'nd' WHEN AO30.id IS NOT NULL OR SO.id IS NOT NULL THEN 'svc' ELSE 'oth' END intent,
    coalesce(QE.nd_bk, 0) = 1 OR L.f9b OR coalesce(AO.a_nd, 0) = 1 set_nd,
    coalesce(QE.svc_bk, 0) = 1 OR L.f9b OR coalesce(AO.a_svc, 0) = 1 OR SO.id IS NOT NULL set_svc,
    (AO.id IS NOT NULL OR SO.id IS NOT NULL) acu_booked, coalesce(IV.inv_nd, 0) inv_nd, coalesce(IV.inv_svc, 0) inv_svc
  FROM L LEFT JOIN QE ON QE.id = L.id LEFT JOIN AO ON AO.id = L.id LEFT JOIN SO ON SO.id = L.id LEFT JOIN IV ON IV.id = L.id LEFT JOIN AO30 ON AO30.id = L.id)
SELECT count(*) n, listagg(r, ';') WITHIN GROUP (ORDER BY r) s FROM (
SELECT concat_ws(',', b, cast(d AS varchar),
  cast(count(*) AS varchar), cast(count_if(q) AS varchar), cast(count_if(c120) AS varchar),
  cast(count_if(q AND intent='nd') AS varchar), cast(count_if(q AND intent='nd' AND set_nd) AS varchar),
  cast(count_if(q AND intent='nd' AND set_nd AND inv_nd > 0) AS varchar), cast(cast(round(sum(CASE WHEN q AND intent='nd' AND set_nd THEN inv_nd ELSE 0 END)) AS bigint) AS varchar),
  cast(count_if(q AND intent='svc') AS varchar), cast(count_if(q AND intent='svc' AND set_svc) AS varchar),
  cast(count_if(q AND intent='svc' AND set_svc AND inv_svc > 0) AS varchar), cast(cast(round(sum(CASE WHEN q AND intent='svc' AND set_svc THEN inv_svc ELSE 0 END)) AS bigint) AS varchar),
  cast(count_if(q AND intent='oth') AS varchar), cast(count_if(f9only) AS varchar), cast(count_if(NOT q AND acu_booked) AS varchar)) r
FROM P GROUP BY b, d) x
