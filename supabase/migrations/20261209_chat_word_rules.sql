-- Chat word rules (Becky 12/9): certain words in channels don't post; the sender is told why and where to ask instead.
-- Applies to channels only (not DMs, not support chats), to people sending from the app.
-- Run once in the Supabase SQL editor (live: dqvuviyqrcrgapmxkoyx).
create table if not exists public.chat_word_rules (
  id uuid primary key default gen_random_uuid(),
  phrase text not null check (length(trim(phrase)) > 0),
  match_mode text not null default 'starts' check (match_mode in ('starts','exact')),
  applies_to text not null default 'agents' check (applies_to in ('agents','everyone')),
  send_to text not null default 'both' check (send_to in ('help','support','both')),
  message text,
  enabled boolean not null default true,
  sort_order int not null default 0,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);
create table if not exists public.chat_word_blocks (
  id uuid primary key default gen_random_uuid(),
  rule_id uuid references public.chat_word_rules(id) on delete set null,
  phrase text,
  profile_id uuid references public.profiles(id) on delete cascade,
  channel_id uuid references public.channels(id) on delete set null,
  excerpt text,
  created_at timestamptz not null default now()
);
alter table public.chat_word_rules enable row level security;
alter table public.chat_word_blocks enable row level security;
create index if not exists chat_word_blocks_created_idx on public.chat_word_blocks (created_at desc);

-- Boxes: open the page / change the rules (owners + whoever is given them in Access & Permissions)
insert into public.perm_catalog (key, module, module_label, module_group, action, label, scopeable, sort, min_level, tab_path)
values ('settings.chat_words', 'settings_config', 'Configuration', 'Admin settings', 'view', 'Open Chat word rules', false, 1007, 'user', null),
       ('chat.words_manage', 'chat', 'Chat', 'Communication', 'special', 'Set up chat word rules (words that don''t post in channels)', false, 413, 'user', '/chat')
on conflict (key) do nothing;

create or replace function public._chat_words_can(p_edit boolean)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin()
      or coalesce((select is_admin from public.profiles where id = auth.uid()), false)
      or public.has_perm('chat.words_manage')
      or (not p_edit and public.has_perm('settings.chat_words'))
$$;

create or replace function public.chat_word_rules_get()
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public._chat_words_can(false) then raise exception 'You don''t have access to Chat word rules.'; end if;
  return jsonb_build_object(
    'can_edit', public._chat_words_can(true),
    'rules', coalesce((select jsonb_agg(to_jsonb(r) order by r.sort_order, r.created_at) from public.chat_word_rules r), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(x order by x->>'created_at' desc) from (
        select jsonb_build_object('created_at', b.created_at, 'phrase', b.phrase, 'excerpt', b.excerpt,
               'who', p.full_name, 'channel', c.name) x
          from public.chat_word_blocks b
          left join public.profiles p on p.id = b.profile_id
          left join public.channels c on c.id = b.channel_id
         order by b.created_at desc limit 50) s), '[]'::jsonb));
end $$;

-- Save the whole list: rows in p_rules are kept/updated/added, rows not in it are removed.
create or replace function public.chat_word_rules_save(p_rules jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare r jsonb; i int := 0; keep uuid[] := '{}'; rid uuid;
begin
  if not public._chat_words_can(true) then raise exception 'You don''t have permission to change Chat word rules.'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_rules, '[]'::jsonb)) loop
    i := i + 1;
    if length(trim(coalesce(r->>'phrase', ''))) = 0 then continue; end if;
    rid := nullif(r->>'id', '')::uuid;
    if rid is not null and exists (select 1 from public.chat_word_rules where id = rid) then
      update public.chat_word_rules set phrase = trim(r->>'phrase'), match_mode = coalesce(r->>'match_mode', 'starts'),
        applies_to = coalesce(r->>'applies_to', 'agents'), send_to = coalesce(r->>'send_to', 'both'),
        message = nullif(trim(coalesce(r->>'message', '')), ''), enabled = coalesce((r->>'enabled')::boolean, true),
        sort_order = i, updated_by = auth.uid(), updated_at = now()
      where id = rid;
    else
      insert into public.chat_word_rules (phrase, match_mode, applies_to, send_to, message, enabled, sort_order, created_by, updated_by)
      values (trim(r->>'phrase'), coalesce(r->>'match_mode', 'starts'), coalesce(r->>'applies_to', 'agents'), coalesce(r->>'send_to', 'both'),
              nullif(trim(coalesce(r->>'message', '')), ''), coalesce((r->>'enabled')::boolean, true), i, auth.uid(), auth.uid())
      returning id into rid;
    end if;
    keep := keep || rid;
  end loop;
  delete from public.chat_word_rules where not (id = any(keep));
  return public.chat_word_rules_get();
end $$;

-- The app logs a stop after the send is refused (the refused insert itself rolls back).
create or replace function public.chat_word_block_log(p_rule uuid, p_channel uuid, p_excerpt text)
returns void language sql security definer set search_path to 'public' as $$
  insert into public.chat_word_blocks (rule_id, phrase, profile_id, channel_id, excerpt)
  select r.id, r.phrase, auth.uid(), p_channel, left(coalesce(p_excerpt, ''), 300)
    from public.chat_word_rules r where r.id = p_rule and auth.uid() is not null
$$;

-- The check runs on every new or edited message, but does nothing unless a rule is on.
create or replace function public.chat_word_rule_check()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare ch record; txt text; r record; staff boolean;
begin
  if auth.uid() is null or new.deleted_at is not null then return new; end if;
  if tg_op = 'UPDATE' and new.body is not distinct from old.body then return new; end if;
  if not exists (select 1 from public.chat_word_rules where enabled) then return new; end if;
  select is_dm, support_line_id into ch from public.channels where id = new.channel_id;
  if not found or coalesce(ch.is_dm, false) or ch.support_line_id is not null then return new; end if;
  txt := lower(replace(regexp_replace(coalesce(new.body, ''), '<[^>]+>', ' ', 'g'), '&nbsp;', ' '));
  staff := public.is_staff();
  for r in select * from public.chat_word_rules where enabled order by sort_order, created_at loop
    if r.applies_to = 'agents' and staff then continue; end if;
    if txt ~ ('\m' || regexp_replace(lower(r.phrase), '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || case when r.match_mode = 'exact' then '\M' else '' end) then
      raise exception using errcode = 'P0001', message = 'CHAT_WORD_RULE:' || jsonb_build_object(
        'rule', r.id, 'phrase', r.phrase, 'send_to', r.send_to,
        'message', coalesce(r.message, 'Messages about "' || r.phrase || '" don''t go in team channels. Please ask the Opsis CX Support team instead.'))::text;
    end if;
  end loop;
  return new;
end $$;

drop trigger if exists trg_chat_word_rule_check on public.messages;
create trigger trg_chat_word_rule_check before insert or update of body on public.messages
  for each row execute function public.chat_word_rule_check();

revoke all on function public.chat_word_rules_get() from public, anon;
revoke all on function public.chat_word_rules_save(jsonb) from public, anon;
revoke all on function public.chat_word_block_log(uuid, uuid, text) from public, anon;
grant execute on function public.chat_word_rules_get() to authenticated;
grant execute on function public.chat_word_rules_save(jsonb) to authenticated;
grant execute on function public.chat_word_block_log(uuid, uuid, text) to authenticated;

-- First rule (Becky's example: an agent asked about intervals in a channel). Turn it off or change it on the page.
insert into public.chat_word_rules (phrase, match_mode, applies_to, send_to, message, sort_order)
select 'interval', 'starts', 'agents', 'both',
       'Questions about your intervals don''t go in team channels. Please send them to the Opsis CX Support team through the Help Center or a support chat.', 1
where not exists (select 1 from public.chat_word_rules);
