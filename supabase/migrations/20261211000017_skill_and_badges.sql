-- Skill score (luck-free, from review accuracy) and fun badges from each player's recent games.
-- Rating stays results-only. Badges and skill use the shared game reviews.
create or replace function public.player_cards(p_ids uuid[])
returns table (user_id uuid, skill int, skill_games int, baseline int, badges jsonb)
language plpgsql stable security definer set search_path = public as $$
declare uid uuid; r record;
  acc5 numeric; n5 int; luck5 numeric; bl5 int; base numeric; nall int; acc20 numeric; n20 int;
  streak int; gwins int; dbl numeric; nrolls int; giant boolean; b jsonb;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  foreach uid in array p_ids[1:60] loop
    continue when not public.can_see(uid);
    -- reviewed games for this player, newest first
    with rv as (
      select (case when g.white = uid then gr.summary->0 else gr.summary->1 end) s, g.created_at, gr.game_no
      from public.game_reviews gr join public.games g on g.id = gr.game_id
      where uid in (g.white, g.black)
      order by g.created_at desc, gr.game_no desc
    ), rv5 as (select * from rv limit 5), rv20 as (select * from rv limit 20)
    select (select avg((s->>'accuracy')::numeric) from rv5), (select count(*) from rv5),
           (select sum((s->>'luck')::numeric) from rv5),
           (select coalesce(sum((s->'counts'->>'blunder')::int), 0) from rv5),
           (select avg((s->>'accuracy')::numeric) from rv), (select count(*) from rv),
           (select avg((s->>'accuracy')::numeric) from rv20), (select count(*) from rv20)
      into acc5, n5, luck5, bl5, base, nall, acc20, n20;

    -- match win streak (finished matches, newest first)
    streak := 0;
    for r in select g.winner = (case when g.white = uid then 0 else 1 end) as won from public.games g
             where g.status = 'finished' and uid in (g.white, g.black) order by g.updated_at desc limit 20 loop
      exit when not r.won;
      streak := streak + 1;
    end loop;

    -- gammons won in the last 5 games
    select count(*) filter (where won and typ in ('2', '3')) into gwins from (
      select (e.payload->>'winner')::int = (case when g.white = uid then 0 else 1 end) won, e.payload->>'type' typ
      from public.game_events e join public.games g on g.id = e.game_id
      where e.type = 'gameover' and uid in (g.white, g.black)
      order by e.created_at desc limit 5) t;

    -- doubles over the last 40 rolls
    select avg(case when (d->>0) = (d->>1) then 1.0 else 0 end), count(*) into dbl, nrolls from (
      select e.payload->'dice' d from public.game_events e join public.games g on g.id = e.game_id
      where e.type = 'turn' and not coalesce((e.payload->>'opening')::boolean, false)
        and e.player = (case when g.white = uid then 0 else 1 end) and uid in (g.white, g.black)
      order by e.created_at desc limit 40) t;

    -- beat someone rated 100+ higher in one of the last 5 rated matches
    select exists (select 1 from (
      select g.id, g.winner = (case when g.white = uid then 0 else 1 end) won from public.games g
      where g.status = 'finished' and g.rated and uid in (g.white, g.black) order by g.updated_at desc limit 5) m
      join public.rating_history mine on mine.game_id = m.id and mine.user_id = uid
      join public.rating_history opp on opp.game_id = m.id and opp.user_id <> uid
      where m.won and opp.before - mine.before >= 100) into giant;

    b := '[]'::jsonb;
    if streak >= 3 then b := b || jsonb_build_object('id', 'fire', 'icon', '🔥', 'name', 'On Fire', 'desc', format('Won %s matches in a row', streak)); end if;
    if giant then b := b || jsonb_build_object('id', 'giant', 'icon', '🗡️', 'name', 'Giant Killer', 'desc', 'Beat someone rated 100+ higher'); end if;
    if n5 >= 3 and nall >= 8 and acc5 >= base + 10 then b := b || jsonb_build_object('id', 'sharp', 'icon', '🎯', 'name', 'Sharpshooter', 'desc', format('Last %s games %s%% accuracy vs usual %s%%', n5, round(acc5), round(base))); end if;
    if n5 >= 3 and bl5 = 0 then b := b || jsonb_build_object('id', 'ice', 'icon', '🧊', 'name', 'Ice Cold', 'desc', format('No blunders in the last %s games', n5)); end if;
    if gwins >= 2 then b := b || jsonb_build_object('id', 'gammon', 'icon', '💀', 'name', 'Gammon Hunter', 'desc', format('%s gammons in the last 5 games', gwins)); end if;
    if n5 >= 3 and luck5 >= 2 then b := b || jsonb_build_object('id', 'lucky', 'icon', '🍀', 'name', 'Lucky Bastard', 'desc', format('Dice handed them +%s points in the last %s games', round(luck5, 1), n5)); end if;
    if nrolls >= 30 and dbl >= 0.3 then b := b || jsonb_build_object('id', 'doubles', 'icon', '🎲', 'name', 'Doubles Machine', 'desc', format('%s%% doubles in the last %s rolls (normal is 17%%)', round(dbl * 100), nrolls)); end if;
    if n5 >= 3 and luck5 <= -2 then b := b || jsonb_build_object('id', 'cursed', 'icon', '🌧️', 'name', 'Cursed Dice', 'desc', format('Dice cost them %s points in the last %s games', round(-luck5, 1), n5)); end if;
    if n5 >= 3 and nall >= 8 and acc5 <= base - 10 then b := b || jsonb_build_object('id', 'off', 'icon', '🥴', 'name', 'Off Night', 'desc', format('Last %s games %s%% accuracy vs usual %s%%', n5, round(acc5), round(base))); end if;

    user_id := uid; skill := case when n20 >= 3 then round(acc20)::int end; skill_games := n20;
    baseline := case when nall >= 3 then round(base)::int end; badges := b;
    return next;
  end loop;
end $$;
revoke execute on function public.player_cards(uuid[]) from public, anon;
grant execute on function public.player_cards(uuid[]) to authenticated;
