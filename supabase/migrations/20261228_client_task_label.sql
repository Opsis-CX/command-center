-- 12/28 (Becky): name shown in task and timer lists only (blank = use name). Already applied to the live database.
alter table public.clients add column if not exists task_label text;
