-- Becky 12/26: anyone new coming through gets the Cedar Park Overflow certification.
-- It follows the Appointment Setter certification (passing that grants the tag below), so it can't move a hire's pipeline step early.
create or replace function public.auto_assign_overflow_cert() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_from uuid; v_to uuid;
begin
  if new.entity_type <> 'profile' then return new; end if;
  select id into v_from from tags where namespace = 'team' and name = 'GarageCo: Appointment Setter';
  if v_from is null or new.tag_id <> v_from then return new; end if;
  if not exists (select 1 from profiles where id = new.entity_id and is_active and role = 'agent') then return new; end if;
  select id into v_to from tags where namespace = 'team' and key = 'cedar_park_same_day_certification';
  if v_to is not null then
    insert into taggables (tag_id, entity_type, entity_id) select v_to, 'profile', new.entity_id
      where not exists (select 1 from taggables where tag_id = v_to and entity_type = 'profile' and entity_id = new.entity_id);
  end if;
  return new;
exception when others then
  raise warning 'overflow cert auto-assign failed for %: %', new.entity_id, sqlerrm; -- never block someone from passing
  return new;
end $$;
revoke all on function public.auto_assign_overflow_cert() from public, anon, authenticated;
drop trigger if exists trg_auto_assign_overflow_cert on public.taggables;
create trigger trg_auto_assign_overflow_cert after insert on public.taggables for each row execute function public.auto_assign_overflow_cert();
