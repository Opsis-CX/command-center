-- Becky 12/23: chat word rules only apply in channels that agents are in. Staff-only channels are never checked.
-- An agent = an active person with the agent role. Test, preview and service accounts don't count
-- ("Hiring Test" sits in Call Center Support Team).
create or replace function public.channel_has_agents(p_channel uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from public.channel_members m join public.profiles p on p.id = m.profile_id
    where m.channel_id = p_channel and p.is_active and not coalesce(p.is_service_account, false)
      and exists (select 1 from unnest(string_to_array(lower(coalesce(p.role, '')), ',')) k where btrim(k) = 'agent')
      and coalesce(p.full_name, '') !~* '\mtest\M'
      and not exists (select 1 from public.role_preview_accounts r where r.profile_id = p.id))
$$;
revoke all on function public.channel_has_agents(uuid) from public, anon, authenticated;

create or replace function public.chat_word_rule_check() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare ch record; txt text; r record; staff boolean;
begin
  if auth.uid() is null or new.deleted_at is not null then return new; end if;
  if tg_op = 'UPDATE' and new.body is not distinct from old.body then return new; end if;
  if not exists (select 1 from public.chat_word_rules where enabled) then return new; end if;
  select is_dm, support_line_id into ch from public.channels where id = new.channel_id;
  if not found or coalesce(ch.is_dm, false) or ch.support_line_id is not null then return new; end if;
  if not public.channel_has_agents(new.channel_id) then return new; end if;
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
end $function$;
