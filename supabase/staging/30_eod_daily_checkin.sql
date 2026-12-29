-- END OF DAY REPORT, 12/28/2026: the same three questions as the weekly sync.
-- "What got done?" keeps using additional_work; "Anything else?" keeps using notes.
-- The 4:30 PM reminder and Corinne's 6:30 PM summary run in production only.
alter table public.daily_reports add column if not exists stuck text;
alter table public.daily_reports add column if not exists needs text;
