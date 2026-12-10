-- ============================================================
-- MEETINGS: "If you were in the meeting, you can see it" (2026-12-10, issue #145)
-- Asked by Becky Jackson for Sarah VanEpps (certification / QA Manager), but applies to everyone.
-- Safe to run more than once. NOT YET APPLIED — must be run against the database.
--
-- 1. New extra read rule on public.meetings: a meeting row is visible to a signed-in person when
--    their full name (or email) is in the meeting's participants list — whatever their role.
--    This is ADDED alongside the existing read rules (Postgres ORs them together), so nobody
--    loses any access they have today.
--    Recordings play through the meeting-share edge function using the row's share_token, so
--    once the row is visible the recording is too.
-- 2. Certification-role staff get the "See meetings they joined" (meetings.view) checkbox so the
--    Meetings page shows in their sidebar when the self-service permission system is on.
-- ============================================================

-- Normalises a participant entry: trims, lower-cases and drops trailing "<email>" / "(note)" parts,
-- so "Sarah VanEpps", " sarah vanepps " and "Sarah VanEpps <sarah@x.com>" all match.
create or replace function public.meeting_participant_norm(p text) returns text
language sql immutable as $$
  select lower(btrim(regexp_replace(coalesce(p, ''), '\s*[<(].*$', '')))
$$;

-- True when the signed-in person is listed in the participants value (works for text[] or jsonb).
create or replace function public.is_meeting_participant(p_participants jsonb) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1
    from public.profiles pr,
         jsonb_array_elements_text(
           case when jsonb_typeof(p_participants) = 'array' then p_participants else '[]'::jsonb end) as part(v)
    where pr.id = auth.uid()
      and (
        (char_length(btrim(coalesce(pr.full_name, ''))) >= 3
          and public.meeting_participant_norm(part.v) = lower(btrim(pr.full_name)))
        or (pr.email is not null and btrim(pr.email) <> ''
          and (lower(btrim(part.v)) = lower(btrim(pr.email))
               or lower(btrim(part.v)) like '%<' || lower(btrim(pr.email)) || '>%'))
      )
  )
$$;
grant execute on function public.is_meeting_participant(jsonb) to authenticated;

alter table public.meetings enable row level security;
drop policy if exists meetings_read_participants on public.meetings;
create policy meetings_read_participants on public.meetings
  for select to authenticated
  using (public.is_meeting_participant(to_jsonb(participants)));

-- Sidebar access for certification-role staff under the self-service permission system
-- (the fixed fallback rules in src/lib/permissions.js already include certification).
do $$
begin
  if to_regclass('public.access_overrides') is not null
     and exists (select 1 from public.perm_catalog where key = 'meetings.view') then
    -- clear any per-person "remove" of meetings.view for certification staff…
    delete from public.access_overrides o
     using public.profiles p
     where o.profile_id = p.id and p.role = 'certification'
       and o.perm_key = 'meetings.view' and o.effect = 'remove';
    -- …and add it for them.
    insert into public.access_overrides (profile_id, perm_key, effect, scope_type)
    select p.id, 'meetings.view', 'add', 'all'
      from public.profiles p
     where p.role = 'certification'
    on conflict (profile_id, perm_key) do update set effect = 'add', scope_type = 'all';
  end if;
end $$;
