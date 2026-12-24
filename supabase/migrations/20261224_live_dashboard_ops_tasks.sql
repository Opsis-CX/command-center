-- Live Dashboard: Agents and Ops cards (Corinne 12/24). Adds running task timers and an ops flag to whos_on_board.
-- Task names follow the Dashboard's rule (dash_whos_on): owners and level 3+ see them, everyone else sees only that a timer is running.
do $$ declare s text := pg_get_functiondef('public.whos_on_board(date)'::regprocedure); n text; m text; begin
  n := replace(s, '''state'', f.state, ''reason'', f.reason, ''since'', f.since)', '''state'', f.state, ''reason'', f.reason, ''since'', f.since, ''ops'', f.profile_id is not null and not public.dash_is_agent(f.profile_id))');
  if n = s then raise exception 'status text not found'; end if;
  m := replace(n, '    ''log'', coalesce(', '    ''tasks'', coalesce((select jsonb_agg(jsonb_build_object(''pid'', p.id, ''name'', p.full_name, ''photo'', p.avatar_url, ''ops'', not public.dash_is_agent(p.id), ''at'', e.started_at,
          ''task'', case when public.is_access_owner() or public.level_rank(public.my_level()) >= 3 then t.name end,
          ''client'', case when public.is_access_owner() or public.level_rank(public.my_level()) >= 3 then c.name end) order by p.full_name)
        from public.time_entries e join public.profiles p on p.id = e.user_id left join public.tasks t on t.id = e.task_id left join public.clients c on c.id = coalesce(e.client_id, t.client_id)
        where e.ended_at is null and e.started_at <= now()), ''[]''::jsonb),
    ''log'', coalesce(');
  if m = n then raise exception 'log text not found'; end if;
  execute m;
end $$;
