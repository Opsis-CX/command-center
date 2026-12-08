-- One-off: manual password reset for two GarageCo CSRs (issue #129).
-- Requested by Becky Jackson in #apple-door, investigated by Turri.
--   · Tara Kelly — Apple Door's email scanner opens her reset links before she can.
--   · Tabitha Schloendorn — was trying the wrong email address.
-- Sets both to the temporary password GarageCoQA2026! and turns on
-- profiles.must_change_password, so the app makes them choose their own
-- password right after they sign in (see ChangePassword "forced" gate in App.jsx).
--
-- Run once against the LIVE database (Supabase → SQL editor). Safe to re-run.
-- Matches on id AND email so it can never touch anyone else; stops if either is missing.

do $$
declare
  n_auth int;
  n_prof int;
begin
  update auth.users
     set encrypted_password = extensions.crypt('GarageCoQA2026!', extensions.gen_salt('bf')),
         updated_at = now()
   where (id, lower(email)) in (
     ('f66dba13-754d-406e-a8cd-a8d9118985d1'::uuid, 'tabitha.schloendorn@appledoor.com'),
     ('c497ecd9-0a42-43b8-895f-322ae94128d3'::uuid, 'tara.kelly@appledoor.com')
   );
  get diagnostics n_auth = row_count;

  update public.profiles
     set must_change_password = true
   where id in ('f66dba13-754d-406e-a8cd-a8d9118985d1', 'c497ecd9-0a42-43b8-895f-322ae94128d3');
  get diagnostics n_prof = row_count;

  if n_auth <> 2 or n_prof <> 2 then
    raise exception 'Expected 2 accounts and 2 profiles, found % and % — nothing changed', n_auth, n_prof;
  end if;
end $$;
