-- Contract signing (Becky 12/26): "something like a Hello Sign in the command center".
-- A FINAL contract is sent to the client's signer by email, then to ours. When both have signed, the signed PDF is
-- filed in the client's Documents and the contract becomes Signed. Links are long random tokens; only their hash is kept.
create table public.finance_sign_requests (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.finance_contracts(id) on delete restrict,
  client_id uuid not null references public.clients(id) on delete restrict,
  title text not null, body text not null, body_sha256 text not null,
  message text check (message is null or length(message) <= 1000),
  status text not null default 'open' check (status in ('open','completed','declined','canceled')),
  document_id uuid references public.finance_client_documents(id) on delete restrict,
  final_sha256 text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  completed_at timestamptz, closed_at timestamptz
);
create unique index finance_sign_one_open on public.finance_sign_requests(contract_id) where status = 'open';
create index on public.finance_sign_requests(client_id);
create table public.finance_sign_signers (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.finance_sign_requests(id) on delete cascade,
  side text not null check (side in ('client','us')), sort int not null,
  name text not null check (length(trim(name)) between 1 and 120),
  email text not null check (email ~* '^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$'),
  token_hash text unique,
  status text not null default 'waiting' check (status in ('waiting','sent','viewed','signed','declined')),
  sent_at timestamptz, viewed_at timestamptz, signed_at timestamptz,
  typed_name text, signer_title text, signature_png text, ip text, user_agent text, decline_reason text,
  unique (request_id, sort)
);
create table public.finance_sign_events (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.finance_sign_requests(id) on delete cascade,
  signer_id uuid references public.finance_sign_signers(id) on delete cascade,
  at timestamptz not null default now(), action text not null, detail text, ip text
);
create index on public.finance_sign_events(request_id);

alter table public.finance_sign_requests enable row level security;
alter table public.finance_sign_signers enable row level security;
alter table public.finance_sign_events enable row level security;
create policy finance_sign_requests_read on public.finance_sign_requests for select to authenticated using (public.finance_is_manager());
create policy finance_sign_signers_read on public.finance_sign_signers for select to authenticated using (public.finance_is_manager());
create policy finance_sign_events_read on public.finance_sign_events for select to authenticated using (public.finance_is_manager());
revoke all on public.finance_sign_requests, public.finance_sign_signers, public.finance_sign_events from anon, authenticated;
grant select on public.finance_sign_requests, public.finance_sign_events to authenticated;
grant select (id, request_id, side, sort, name, email, status, sent_at, viewed_at, signed_at, typed_name, signer_title, decline_reason) on public.finance_sign_signers to authenticated;

-- What was signed, and the history, can't be changed afterwards.
create function public.finance_sign_guard() returns trigger language plpgsql set search_path to 'public','pg_temp' as $$
begin
  if tg_table_name = 'finance_sign_events' then raise exception 'The signing history cannot be changed.'; end if;
  if tg_table_name = 'finance_sign_requests' then
    if (new.contract_id,new.client_id,new.title,new.body,new.body_sha256,new.created_at) is distinct from (old.contract_id,old.client_id,old.title,old.body,old.body_sha256,old.created_at) then raise exception 'The wording sent for signature cannot be changed.'; end if;
    if old.status <> 'open' then raise exception 'This signing request is closed.'; end if;
  elsif old.status in ('signed','declined') then raise exception 'This person has already answered.'; end if;
  return new;
end $$;
create trigger finance_sign_requests_guard before update on public.finance_sign_requests for each row execute function public.finance_sign_guard();
create trigger finance_sign_signers_guard before update on public.finance_sign_signers for each row execute function public.finance_sign_guard();
create trigger finance_sign_events_guard before update on public.finance_sign_events for each row execute function public.finance_sign_guard();

-- Staff: start a request from a final contract. Blank signature lines point at the signature page instead.
create function public.finance_sign_start(p_contract uuid, p_client_name text, p_client_email text, p_our_name text, p_our_email text, p_message text default null)
returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare c public.finance_contracts%rowtype; v_id uuid; v_body text;
begin
  perform public._fence_need_all();
  if not public.finance_is_manager() then raise exception 'Not allowed'; end if;
  select * into c from public.finance_contracts where id = p_contract for update;
  if not found then raise exception 'That contract no longer exists'; end if;
  if c.status <> 'final' then raise exception 'Make the contract final before sending it for signature.'; end if;
  if coalesce(trim(p_client_name),'') = '' or coalesce(trim(p_our_name),'') = '' then raise exception 'Enter both signers'' names.'; end if;
  if lower(trim(p_client_email)) = lower(trim(p_our_email)) then raise exception 'The two signers need different email addresses.'; end if;
  if exists (select 1 from public.finance_sign_requests where contract_id = c.id and status = 'open') then raise exception 'This contract is already out for signature.'; end if;
  v_body := regexp_replace(c.body, '_{5,}', '[see the signature page]', 'g');
  insert into public.finance_sign_requests (contract_id, client_id, title, body, body_sha256, message, created_by)
  values (c.id, c.client_id, c.title, v_body, encode(sha256(convert_to(v_body,'UTF8')),'hex'), nullif(trim(coalesce(p_message,'')),''), auth.uid()) returning id into v_id;
  insert into public.finance_sign_signers (request_id, side, sort, name, email) values
    (v_id, 'client', 1, trim(p_client_name), lower(trim(p_client_email))), (v_id, 'us', 2, trim(p_our_name), lower(trim(p_our_email)));
  insert into public.finance_sign_events (request_id, action, detail) values (v_id, 'created', (select full_name from public.profiles where id = auth.uid()));
  return v_id;
end $$;
create function public.finance_sign_cancel(p_request uuid) returns void language plpgsql security definer set search_path to 'public','pg_temp' as $$
begin
  perform public._fence_need_all();
  if not public.finance_is_manager() then raise exception 'Not allowed'; end if;
  update public.finance_sign_requests set status = 'canceled', closed_at = now() where id = p_request and status = 'open';
  if not found then raise exception 'This signing request is already closed.'; end if;
  insert into public.finance_sign_events (request_id, action, detail) values (p_request, 'canceled', (select full_name from public.profiles where id = auth.uid()));
end $$;
create function public.finance_sign_can_send() returns boolean language sql stable security definer set search_path to 'public','pg_temp' as $$ select public.finance_is_manager() and public._fence_all() $$;

-- Server only: what a link shows, and recording an answer. A link works only on an open, unexpired request whose contract is still final, in turn.
create function public.finance_sign_view(p_hash text, p_ip text) returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare s public.finance_sign_signers%rowtype; r public.finance_sign_requests%rowtype; v_state text; v_contract text;
begin
  select * into s from public.finance_sign_signers where token_hash = p_hash;
  if not found then return jsonb_build_object('state','unknown'); end if;
  select * into r from public.finance_sign_requests where id = s.request_id;
  select status into v_contract from public.finance_contracts where id = r.contract_id;
  v_state := case when r.status = 'completed' then 'completed' when r.status <> 'open' then r.status when s.status = 'signed' then 'signed'
    when v_contract <> 'final' then 'canceled' when r.expires_at < now() then 'expired' else 'ready' end;
  if v_state = 'ready' and s.status = 'sent' then
    update public.finance_sign_signers set status = 'viewed', viewed_at = now() where id = s.id;
    insert into public.finance_sign_events (request_id, signer_id, action, ip) values (r.id, s.id, 'opened', p_ip);
  end if;
  return jsonb_build_object('state', v_state, 'request_id', r.id, 'title', r.title, 'name', s.name, 'side', s.side, 'message', case when s.side='client' then r.message end, 'expires_at', r.expires_at)
    || case when v_state in ('ready','signed','completed') then jsonb_build_object('body', r.body) else '{}'::jsonb end;
end $$;
create function public.finance_sign_answer(p_hash text, p_sign boolean, p_typed text, p_title text, p_png text, p_reason text, p_ip text, p_ua text) returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare s public.finance_sign_signers%rowtype; r public.finance_sign_requests%rowtype; v_next uuid;
begin
  select * into s from public.finance_sign_signers where token_hash = p_hash;
  if not found then raise exception 'This link isn''t active.'; end if;
  select * into r from public.finance_sign_requests where id = s.request_id for update;
  select * into s from public.finance_sign_signers where id = s.id for update;
  if s.token_hash is distinct from p_hash or r.status <> 'open' or r.expires_at < now() or not exists (select 1 from public.finance_contracts where id = r.contract_id and status = 'final') then raise exception 'This link isn''t active.'; end if;
  if s.status in ('signed','declined') then raise exception 'You''ve already answered.'; end if;
  if exists (select 1 from public.finance_sign_signers where request_id = r.id and sort < s.sort and status <> 'signed') then raise exception 'It isn''t your turn to sign yet.'; end if;
  if p_sign then
    if length(trim(coalesce(p_typed,''))) < 2 then raise exception 'Type your full name.'; end if;
    update public.finance_sign_signers set status='signed', signed_at=now(), typed_name=left(trim(p_typed),120), signer_title=nullif(left(trim(coalesce(p_title,'')),120),''), signature_png=p_png, ip=p_ip, user_agent=left(p_ua,300) where id=s.id;
    insert into public.finance_sign_events (request_id, signer_id, action, detail, ip) values (r.id, s.id, 'signed', 'Agreed to sign electronically', p_ip);
    select id into v_next from public.finance_sign_signers where request_id=r.id and status <> 'signed' order by sort limit 1;
    return jsonb_build_object('request_id', r.id, 'next', v_next, 'all_signed', v_next is null);
  end if;
  update public.finance_sign_signers set status='declined', decline_reason=left(trim(coalesce(p_reason,'')),1000), ip=p_ip, user_agent=left(p_ua,300) where id=s.id;
  update public.finance_sign_requests set status='declined', closed_at=now() where id=r.id;
  insert into public.finance_sign_events (request_id, signer_id, action, detail, ip) values (r.id, s.id, 'declined', left(p_reason,1000), p_ip);
  return jsonb_build_object('request_id', r.id, 'declined', true);
end $$;
create function public.finance_sign_complete(p_request uuid, p_path text, p_size bigint, p_sha text) returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare r public.finance_sign_requests%rowtype; v_doc uuid;
begin
  select * into r from public.finance_sign_requests where id = p_request for update;
  if not found then raise exception 'Unknown request'; end if;
  if r.status = 'completed' then return r.document_id; end if;
  if r.status <> 'open' or exists (select 1 from public.finance_sign_signers where request_id = r.id and status <> 'signed') then raise exception 'Not everyone has signed.'; end if;
  insert into public.finance_client_documents (client_id, kind, title, storage_path, file_name, file_size, mime_type, signed_on, notes, created_by)
  values (r.client_id, case when r.title ~* '\mnda\M|non-?disclosure' then 'nda' when r.title ~* 'amendment' then 'amendment' else 'contract' end, r.title, p_path,
    left(trim(regexp_replace(r.title, '[^A-Za-z0-9 ._-]+', ' ', 'g')), 100) || ' - signed.pdf', p_size, 'application/pdf', (now() at time zone 'America/New_York')::date, 'Signed electronically in Command Center.', r.created_by) returning id into v_doc;
  update public.finance_contracts set status='signed', document_id=v_doc, signed_at=now() where id=r.contract_id;
  update public.finance_sign_requests set status='completed', completed_at=now(), closed_at=now(), document_id=v_doc, final_sha256=p_sha where id=r.id;
  insert into public.finance_sign_events (request_id, action, detail) values (r.id, 'completed', 'Signed copy saved in Documents');
  return v_doc;
end $$;
revoke all on function public.finance_sign_guard(), public.finance_sign_start(uuid,text,text,text,text,text), public.finance_sign_cancel(uuid), public.finance_sign_can_send(), public.finance_sign_view(text,text), public.finance_sign_answer(text,boolean,text,text,text,text,text,text), public.finance_sign_complete(uuid,text,bigint,text) from public, anon, authenticated;
grant execute on function public.finance_sign_start(uuid,text,text,text,text,text), public.finance_sign_cancel(uuid), public.finance_sign_can_send() to authenticated;
grant execute on function public.finance_sign_can_send(), public.finance_sign_view(text,text), public.finance_sign_answer(text,boolean,text,text,text,text,text,text), public.finance_sign_complete(uuid,text,bigint,text) to service_role;
