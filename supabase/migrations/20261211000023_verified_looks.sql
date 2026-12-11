-- Server-verified unlocks (earned in online games, so they can't be faked) and each member's equipped look.
-- In an online match the rarer look is shown to both players; ties go to the higher-rated player.

alter table public.profiles add column if not exists equip jsonb not null default '{}'::jsonb
  check (jsonb_typeof(equip) = 'object' and pg_column_size(equip) < 300);

-- which unlocks a member has earned in online play
create or replace function public.server_unlocks(uid uuid) returns text[]
language sql stable security definer set search_path = public as $$
  with ev as (
    select e.game_id, e.seq, e.type, e.player, e.payload, (case when g.white = uid then 0 else 1 end) me,
           sum(case when e.type = 'gamestart' then 1 else 0 end) over (partition by e.game_id order by e.seq) gno
    from public.game_events e join public.games g on g.id = e.game_id
    where uid in (g.white, g.black)
  ), gm as (
    select game_id, gno, me,
      bool_or(type = 'gameover' and (payload->>'winner')::int = me) won,
      bool_or(type = 'gameover' and (payload->>'winner')::int <> me) lost,
      max(case when type = 'gameover' then payload->>'type' end) typ,
      max(case when type = 'gameover' then (payload->>'cube')::int end) cube,
      bool_or(type = 'take' and player = me) took,
      bool_or(type = 'double' and player = me and (payload->'cube'->>'v')::int >= 2) redoubled,
      count(*) filter (where type = 'turn' and player = me and payload->'dice'->>0 = '6' and payload->'dice'->>1 = '6') sixes
    from ev group by 1, 2, 3
  ), rv as (
    select (case when g.white = uid then gr.summary->0 else gr.summary->1 end) s, gr.game_id, gr.game_no
    from public.game_reviews gr join public.games g on g.id = gr.game_id where uid in (g.white, g.black)
  ), keys as (
    select 'games10' k where (select count(*) from gm where won or lost) >= 10
    union all select 'wins5' where (select count(*) from gm where won) >= 5
    union all select 'loss5' where (select count(*) from gm where lost) >= 5
    union all select 'strong3' where (select count(*) from public.games g where g.status = 'finished' and uid in (g.white, g.black)
                                       and g.winner = (case when g.white = uid then 0 else 1 end)) >= 3
    union all select 'cube8' where exists (select 1 from gm where won and cube >= 8)
    union all select 'gammon' where exists (select 1 from gm where won and typ in ('2', '3'))
    union all select 'bg' where exists (select 1 from gm where won and typ = '3')
    union all select 'takewin' where exists (select 1 from gm where won and took)
    union all select 'redouble' where exists (select 1 from gm where won and redoubled)
    union all select 'sixes3' where exists (select 1 from gm where sixes >= 3)
    union all select 'acc80' where exists (select 1 from rv where (s->>'decisions')::int >= 8 and (s->>'accuracy')::int >= 80)
    union all select 'blunder3' where exists (select 1 from rv where (s->'counts'->>'blunder')::int >= 3)
    union all select 'badluck' where exists (select 1 from rv join gm on gm.game_id = rv.game_id and gm.gno = rv.game_no
                                             where gm.won and (rv.s->>'luck')::numeric < -0.5)
  )
  select coalesce(array_agg(distinct k), '{}') from keys;
$$;

create or replace function public.my_unlocks() returns text[]
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member() then return '{}'; end if;
  return public.server_unlocks(auth.uid());
end $$;

-- save your look; items you haven't earned online are stored as the free default
create or replace function public.set_equip(p_board text, p_checkers text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u text[]; need jsonb := '{
  "board": {"walnut": null, "tournament": null, "midnight": null, "marble": "wins5", "gold": "strong3", "neon": "games10", "kitchen": "loss5", "casino": "cube8"},
  "checkers": {"classic": null, "ruby": null, "gold": "gammon", "diamond": "bg", "chips": "takewin", "caps": "acc80", "ducks": "blunder3"}
}'; b text; c text;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  u := public.server_unlocks(auth.uid());
  b := case when need->'board' ? p_board and (need->'board'->>p_board is null or need->'board'->>p_board = any(u)) then p_board else 'walnut' end;
  c := case when need->'checkers' ? p_checkers and (need->'checkers'->>p_checkers is null or need->'checkers'->>p_checkers = any(u)) then p_checkers else 'classic' end;
  update public.profiles set equip = jsonb_build_object('board', b, 'checkers', c) where id = auth.uid();
  return jsonb_build_object('board', b, 'checkers', c);
end $$;

revoke execute on function public.server_unlocks(uuid) from public, anon, authenticated;
revoke execute on function public.my_unlocks(), public.set_equip(text, text) from public, anon;
grant execute on function public.my_unlocks(), public.set_equip(text, text) to authenticated;
