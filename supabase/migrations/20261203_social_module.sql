-- Social module (2026-12-03, Becky): connect Facebook Pages + Instagram Business accounts per brand,
-- queue posts with images, and publish them on schedule (pg_cron -> social-publish edge function).
-- Admins only for now (RLS on is_admin()). Tokens live in social_tokens, which has NO policies:
-- only the service role (edge functions) can read or write them.

create table if not exists public.social_brands (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.social_accounts (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.social_brands(id) on delete cascade,
  network text not null check (network in ('facebook','instagram')),
  external_id text not null,
  name text,
  handle text,
  picture_url text,
  status text not null default 'active' check (status in ('active','disconnected','error')),
  last_error text,
  connected_at timestamptz not null default now(),
  unique (brand_id, network, external_id)
);

create table if not exists public.social_tokens (
  account_id uuid primary key references public.social_accounts(id) on delete cascade,
  access_token text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.social_oauth_states (
  state text primary key,
  brand_id uuid not null references public.social_brands(id) on delete cascade,
  profile_id uuid,
  return_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.social_posts (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.social_brands(id) on delete cascade,
  caption text not null default '',
  image_urls text[] not null default '{}',
  link_url text,
  account_ids uuid[] not null default '{}',
  scheduled_at timestamptz,
  status text not null default 'draft'
    check (status in ('draft','scheduled','publishing','published','partial','failed','canceled')),
  results jsonb not null default '{}'::jsonb,   -- { <account_id>: { ok, id?, url?, error? } }
  error text,
  campaign text,
  notes text,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz
);
create index if not exists social_posts_due_idx on public.social_posts (status, scheduled_at);
create index if not exists social_posts_brand_idx on public.social_posts (brand_id, scheduled_at);

create or replace function public.social_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists social_posts_touch on public.social_posts;
create trigger social_posts_touch before update on public.social_posts for each row execute function public.social_touch();

alter table public.social_brands enable row level security;
alter table public.social_accounts enable row level security;
alter table public.social_tokens enable row level security;
alter table public.social_oauth_states enable row level security;
alter table public.social_posts enable row level security;

drop policy if exists social_brands_admin on public.social_brands;
create policy social_brands_admin on public.social_brands for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists social_accounts_admin on public.social_accounts;
create policy social_accounts_admin on public.social_accounts for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists social_posts_admin on public.social_posts;
create policy social_posts_admin on public.social_posts for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- social_tokens / social_oauth_states: intentionally no policies (service role only).
revoke all on public.social_tokens from anon, authenticated;
revoke all on public.social_oauth_states from anon, authenticated;

-- Claim due posts atomically so two overlapping cron runs never double-post.
create or replace function public.social_claim_due(max_rows int default 10)
returns setof public.social_posts language plpgsql security definer set search_path = public as $$
begin
  return query
  update public.social_posts p set status = 'publishing'
  where p.id in (
    select id from public.social_posts
    where status = 'scheduled' and scheduled_at <= now()
    order by scheduled_at limit max_rows
    for update skip locked)
  returning p.*;
end $$;
revoke all on function public.social_claim_due(int) from public, anon, authenticated;

-- Public image bucket (Instagram and Facebook fetch images by URL). Admins upload.
insert into storage.buckets (id, name, public) values ('social-media', 'social-media', true)
on conflict (id) do nothing;
drop policy if exists social_media_admin_write on storage.objects;
create policy social_media_admin_write on storage.objects for insert to authenticated
  with check (bucket_id = 'social-media' and public.is_admin());
drop policy if exists social_media_admin_update on storage.objects;
create policy social_media_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'social-media' and public.is_admin());
drop policy if exists social_media_admin_delete on storage.objects;
create policy social_media_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'social-media' and public.is_admin());

-- Cron secret (random, stored server-side) + a job every 5 minutes.
insert into public.integration_secrets (key, value)
values ('social_cron_secret', encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (key) do nothing;

select cron.unschedule('social-publish') where exists (select 1 from cron.job where jobname = 'social-publish');
select cron.schedule('social-publish', '*/5 * * * *', $cron$
  select net.http_post(
    url := 'https://dqvuviyqrcrgapmxkoyx.supabase.co/functions/v1/social-publish',
    headers := jsonb_build_object('Content-Type','application/json',
      'x-cron-secret', (select value from public.integration_secrets where key = 'social_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000)
  where exists (select 1 from public.social_posts where status = 'scheduled' and scheduled_at <= now());
$cron$);
