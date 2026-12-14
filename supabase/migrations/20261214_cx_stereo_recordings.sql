-- Stereo recordings on Advanced-engine calls (Rob's requirement #103, Becky 12/14). See edge fn cx-stereo.
alter table public.cx_interactions
  add column if not exists stereo_sid text, add column if not exists stereo_call_sid text,
  add column if not exists stereo_url text, add column if not exists stereo_secs int;

create or replace function public.cx_stereo_kick() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare act text;
begin
  if tg_op = 'UPDATE' and new.recording_sid is not null and old.recording_sid is null and new.stereo_sid is null then act := 'start';
  elsif tg_op = 'UPDATE' and new.recording_paused is distinct from old.recording_paused and new.stereo_sid is not null then act := 'sync';
  else return new; end if;
  perform net.http_post('https://dqvuviyqrcrgapmxkoyx.supabase.co/functions/v1/cx-stereo',
    jsonb_build_object('action', act, 'i', new.id), '{}'::jsonb,
    jsonb_build_object('Content-Type', 'application/json', 'x-callqa-secret', (select value from integration_secrets where key = 'callqa_webhook_secret')), 30000);
  return new;
exception when others then return new;   -- never block the call engine
end $$;

drop trigger if exists cx_stereo_kick on public.cx_interactions;
create trigger cx_stereo_kick after update of recording_sid, recording_paused on public.cx_interactions
  for each row execute function public.cx_stereo_kick();
