-- Weekly quality preview: Becky added Marc Lupinacci (12/24).
create or replace function public.quality_page_ok() returns boolean language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null and auth.uid() in ('2825c623-847e-4747-9234-ee5579f1afcb'::uuid, '998fb347-4c51-483a-93ba-63ca29ce2d88'::uuid, 'b31cf834-22a6-414c-b70d-ad4b7f6e6caa'::uuid) -- Becky, Rob Acheatel, Marc Lupinacci
$$;
