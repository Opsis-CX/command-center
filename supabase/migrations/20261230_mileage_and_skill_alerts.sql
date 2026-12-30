-- 12/30 (Becky): mileage tracker (Start / End drive), reimbursement fixes, and Five9 skill-change alerts.

-- 1) Submitting a purchase failed for anyone without access to every client (Tiffany, Bre): the "tell the owners" step
--    asked finance_manager_ids(), which is fenced to the caller. Triggers now use this private copy.
create or replace function public._finance_notify_ids() returns setof uuid language sql stable security definer set search_path to 'public', 'pg_temp' as $f$
  select p.id from public.profiles p
  where coalesce(p.is_active, true) and p.client_id is null
    and (coalesce(p.is_admin, false)
      or exists (select 1 from regexp_split_to_table(lower(coalesce(p.role, '')), '\s*,\s*') r(x) where trim(r.x) in ('admin', 'owner'))
      or exists (select 1 from public.profile_roles pr join public.roles rl on rl.id = pr.role_id where pr.profile_id = p.id and rl.level >= 90));
$f$;
revoke all on function public._finance_notify_ids() from public, anon, authenticated;

create or replace function public.finance_submission_notify() returns trigger language plpgsql security definer set search_path to 'public', 'pg_temp' as $f$
declare v_name text; v_title text;
begin
  if tg_op = 'INSERT' then
    select full_name into v_name from public.profiles where id = new.submitted_by;
    insert into public.notifications (recipient_id, type, title, body, link, actor_id, actor_name)
    select m, 'finance_purchase_submitted', 'New purchase submitted',
           coalesce(v_name, 'Someone') || ' submitted ' || new.item || ' ($' || to_char(new.amount, 'FM999,999,990.00') || ')',
           '/finance', new.submitted_by, v_name
    from public._finance_notify_ids() m where m <> new.submitted_by;
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status in ('needs_info', 'approved', 'rejected', 'reimbursed') then
      v_title := case new.status when 'needs_info' then 'Purchase needs more information' when 'approved' then 'Purchase approved'
                 when 'rejected' then 'Purchase rejected' else 'Purchase reimbursed' end;
      insert into public.notifications (recipient_id, type, title, body, link, actor_id, actor_name)
      values (new.submitted_by, 'finance_purchase_update', v_title,
              new.item || coalesce(': ' || nullif(trim(new.owner_message), ''), ''), '/submit-purchase',
              auth.uid(), (select full_name from public.profiles where id = auth.uid()));
    elsif new.status = 'received' and old.status = 'needs_info' then
      select full_name into v_name from public.profiles where id = new.submitted_by;
      insert into public.notifications (recipient_id, type, title, body, link, actor_id, actor_name)
      select m, 'finance_purchase_submitted', 'Purchase resubmitted', coalesce(v_name, 'Someone') || ' updated ' || new.item, '/finance', new.submitted_by, v_name
      from public._finance_notify_ids() m where m <> new.submitted_by;
    end if;
  end if;
  return new;
end $f$;

-- 2) Mileage
create table if not exists public.mileage_rates (effective_from date primary key, rate numeric(6,4) not null check (rate > 0));
alter table public.mileage_rates enable row level security;
insert into public.mileage_rates values ('2026-07-01', 0.76), ('2027-01-01', 0.765) on conflict do nothing;
create policy mileage_rates_read on public.mileage_rates for select to authenticated using (public.finance_can_submit_purchase() or public.finance_is_manager());

create table if not exists public.mileage_drives (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  purpose text not null check (length(trim(purpose)) > 0),
  status text not null default 'active' check (status in ('active', 'ended', 'needs_miles', 'missed', 'cancelled')),
  drive_date date not null default ((now() at time zone 'America/New_York')::date),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  points jsonb not null default '[]'::jsonb,   -- [{kind:start|stop|end, lat, lng, at, label}]
  miles numeric(8,1), rate numeric(6,4), amount numeric(10,2),
  submission_id uuid references public.finance_submissions(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists mileage_one_active on public.mileage_drives (profile_id) where status = 'active';
create index if not exists mileage_by_person on public.mileage_drives (profile_id, drive_date desc);
alter table public.mileage_drives enable row level security;
-- read only from the app: drives are written by the drive-tracker function, so miles can't be typed in
create policy mileage_drives_read on public.mileage_drives for select to authenticated using (public.finance_own_row(profile_id) or public.finance_is_manager());
revoke insert, update, delete, truncate on public.mileage_drives, public.mileage_rates from anon, authenticated;

create or replace function public.mileage_send() returns uuid language plpgsql security definer set search_path to 'public', 'pg_temp' as $f$
declare v_id uuid; r record; v_ids uuid[];
begin
  if auth.uid() is null or not public.finance_can_submit_purchase() or not public.finance_is_internal_person() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select array_agg(id) into v_ids from (select id from public.mileage_drives where profile_id = auth.uid() and status = 'ended' and submission_id is null and amount > 0 for update) x;
  if v_ids is null then raise exception 'There are no finished drives to send.'; end if;
  select count(*) n, sum(miles) miles, sum(amount) amount, max(drive_date) d, min(drive_date) d0, string_agg(distinct purpose, '; ') purposes,
    string_agg(to_char(drive_date, 'Mon FMDD') || ': ' || coalesce((select string_agg(p->>'label', ' → ' order by o) from jsonb_array_elements(points) with ordinality q(p, o)), '')
      || ' · ' || miles || ' mi at $' || trim(to_char(rate, 'FM0.0009')) || ' = $' || to_char(amount, 'FM999,990.00') || ' (' || purpose || ')', E'\n' order by started_at) lines
    into r from public.mileage_drives where id = any (v_ids);
  insert into public.finance_submissions (submitted_by, item, vendor, amount, purchase_date, paid_with, company_id, category_id, purpose, notes, reimburse, no_receipt_reason)
  values (auth.uid(), 'Mileage: ' || r.miles || ' miles, ' || r.n || case when r.n = 1 then ' drive' else ' drives' end, 'Mileage', r.amount, r.d, 'Personal vehicle',
    (select id from public.finance_companies where name = 'OpsisCx' and active limit 1),
    (select id from public.finance_categories where name = 'Travel and meals' and active limit 1),
    left(r.purposes, 500), r.lines, true, 'Mileage log (no receipt needed)')
  returning id into v_id;
  update public.mileage_drives set submission_id = v_id where id = any (v_ids);
  return v_id;
end $f$;
revoke all on function public.mileage_send() from public, anon;
grant execute on function public.mileage_send() to authenticated;

-- A returned mileage submission can be explained but its amount can't be changed.
create or replace function public.finance_submission_guard() returns trigger language plpgsql set search_path to 'public', 'pg_temp' as $f$
begin
  new.updated_at := now();
  if auth.uid() is not null and not public.finance_is_manager() then
    if tg_op = 'INSERT' then
      if new.submitted_by is distinct from auth.uid() then
        raise exception 'You can only submit a purchase in your own name';
      end if;
      new.status := 'received'; new.owner_message := null;
      new.reviewed_by := null; new.reviewed_at := null; new.purchase_id := null;
    elsif tg_op = 'UPDATE' then
      if old.status <> 'needs_info' or new.status <> 'received' then
        raise exception 'You can only edit a submission that was returned to you';
      end if;
      new.submitted_by := old.submitted_by; new.owner_message := old.owner_message;
      new.reviewed_by := old.reviewed_by; new.reviewed_at := old.reviewed_at; new.purchase_id := old.purchase_id;
      if exists (select 1 from public.mileage_drives d where d.submission_id = old.id) then
        new.amount := old.amount; new.item := old.item; new.vendor := old.vendor; new.purchase_date := old.purchase_date;
      end if;
    end if;
  end if;
  return new;
end $f$;

-- Sales Lead can submit purchases and mileage
insert into public.access_role_permissions (role_id, perm_key)
select r.id, 'finance.create' from public.access_roles r where r.name = 'Sales Lead' and r.archived_at is null
  and not exists (select 1 from public.access_role_permissions x where x.role_id = r.id and x.perm_key = 'finance.create');

-- 3) Five9 skill alerts: tell Becky and Corinne ~10 minutes before someone's interval type changes.
create table if not exists public.five9_skill_rules (
  schedule_id uuid primary key references public.schedules(id) on delete cascade,
  label text not null, skills text not null, active boolean not null default true);
create table if not exists public.five9_skill_alerts (
  id uuid primary key default gen_random_uuid(), profile_id uuid not null references public.profiles(id) on delete cascade,
  starts_at timestamptz not null, schedule_id uuid not null, message text not null, created_at timestamptz not null default now(),
  unique (profile_id, starts_at));
create table if not exists public.five9_skill_alert_people (profile_id uuid primary key references public.profiles(id) on delete cascade);
alter table public.five9_skill_rules enable row level security;
alter table public.five9_skill_alerts enable row level security;
alter table public.five9_skill_alert_people enable row level security;
insert into public.five9_skill_rules (schedule_id, label, skills)
select id, case when title = 'GarageCo LSA Chats' then 'LSA chats' else 'Appointment Setter' end,
  case when title = 'GarageCo LSA Chats' then 'GarageCo LSA priority 1, Cedar Park Overflow priority 2, web leads OFF'
       else 'Cedar Park Overflow priority 1, web leads priority 2, GarageCo LSA OFF' end
from public.schedules where title in ('GarageCo LSA Chats', 'GarageCo: Appointment Setters') on conflict do nothing;
insert into public.five9_skill_alert_people select id from public.profiles where full_name in ('Becky Jackson', 'Corinne Kerper') and is_active on conflict do nothing;

create or replace function public.five9_skill_watch(p_now timestamptz default now()) returns integer language plpgsql security definer set search_path to 'public', 'pg_temp' as $f$
declare r record; n integer := 0; v_id uuid; v_msg text;
begin
  for r in
    with c as (
      select sc.profile_id, b.schedule_id, (b.block_date + b.start_time) at time zone 'America/New_York' s
      from public.shift_claims sc join public.shift_blocks b on b.id = sc.shift_block_id join public.five9_skill_rules x on x.schedule_id = b.schedule_id and x.active
      where b.block_date between (p_now at time zone 'America/New_York')::date - 45 and (p_now at time zone 'America/New_York')::date + 1 and coalesce(sc.status, '') <> 'no_show'),
    l as (select *, lag(schedule_id) over (partition by profile_id order by s) prev from c)
    select l.*, x.label, x.skills, p.full_name from l join public.five9_skill_rules x on x.schedule_id = l.schedule_id join public.profiles p on p.id = l.profile_id
    where l.s > p_now - interval '25 minutes' and l.s <= p_now + interval '10 minutes' and l.prev is distinct from l.schedule_id
  loop
    v_msg := r.full_name || ' switches to ' || r.label || ' at ' || to_char(r.s at time zone 'America/New_York', 'FMHH12:MI AM') || ' ET. Set: ' || r.skills || '.';
    v_id := null;
    insert into public.five9_skill_alerts (profile_id, starts_at, schedule_id, message) values (r.profile_id, r.s, r.schedule_id, v_msg) on conflict do nothing returning id into v_id;
    if v_id is not null then
      insert into public.notifications (recipient_id, type, title, body, link)
      select profile_id, 'five9_skill_change', 'Five9 skill change: ' || r.full_name, v_msg, '/whos-on' from public.five9_skill_alert_people;
      n := n + 1;
    end if;
  end loop;
  return n;
end $f$;
revoke all on function public.five9_skill_watch(timestamptz) from public, anon, authenticated;

select cron.schedule('five9-skill-alerts', '*/2 * * * *', 'select public.five9_skill_watch()');
