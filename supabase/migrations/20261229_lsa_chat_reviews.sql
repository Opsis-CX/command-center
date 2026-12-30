-- LSA chat quality reviews (Becky, 12/29/2026). Applied live as lsa_lead_history (edit history + trigger, see that
-- migration in supabase_migrations) and lsa_chat_reviews (below). Scoring and edits go through the lsa-chat-review
-- edge function, so nobody writes here directly.
create table if not exists public.lsa_chat_reviews (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null unique references public.lsa_leads(id) on delete cascade,
  chat_text text not null,
  chat_source text not null default 'pasted',
  items jsonb not null default '[]'::jsonb,
  points numeric not null default 0,
  max_points numeric not null default 0,
  score integer,
  agents jsonb not null default '[]'::jsonb,
  missed jsonb not null default '[]'::jsonb,
  edits jsonb not null default '[]'::jsonb,
  model text,
  scored_by uuid references public.profiles(id) on delete set null,
  scored_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  coached_by uuid references public.profiles(id) on delete set null,
  coached_at timestamptz
);
alter table public.lsa_chat_reviews enable row level security;
revoke all on public.lsa_chat_reviews from anon;
revoke insert, update, delete, truncate on public.lsa_chat_reviews from authenticated;
create policy lsa_chat_reviews_staff_read on public.lsa_chat_reviews for select to authenticated using ((select public.is_staff()));
create index if not exists lsa_chat_reviews_scored_at on public.lsa_chat_reviews (scored_at desc);
