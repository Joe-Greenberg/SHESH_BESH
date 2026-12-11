-- Mutual cancel: either player asks, the other accepts. A cancelled match is marked 'abandoned' and doesn't count
-- toward ratings, records, badges, unlocks or owner metrics; its shared reviews are removed.
create table if not exists public.cancel_requests (
  game_id uuid primary key references public.games(id) on delete cascade,
  from_user uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'declined', 'accepted')),
  created_at timestamptz not null default now()
);
alter table public.cancel_requests enable row level security;
revoke all on public.cancel_requests from anon, authenticated;
grant select on public.cancel_requests to authenticated;
create policy "players see cancel requests" on public.cancel_requests for select to authenticated using (
  exists (select 1 from public.games g where g.id = game_id and (select auth.uid()) in (g.white, g.black)));
alter publication supabase_realtime add table public.cancel_requests;

create or replace function public.do_cancel(p_game uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.games set status = 'abandoned', version = version + 1, updated_at = now() where id = p_game and status = 'active';
  delete from public.game_reviews where game_id = p_game;
  update public.cancel_requests set status = 'accepted' where game_id = p_game;
end $$;

create or replace function public.request_cancel(p_game uuid) returns text
language plpgsql security definer set search_path = public as $$
declare g public.games; r public.cancel_requests;
begin
  select * into g from public.games where id = p_game;
  if g.id is null or auth.uid() not in (g.white, g.black) then raise exception 'Not your game'; end if;
  if g.status <> 'active' then raise exception 'This match is already over'; end if;
  select * into r from public.cancel_requests where game_id = p_game;
  if r.game_id is not null and r.status = 'pending' and r.from_user <> auth.uid() then
    perform public.do_cancel(p_game); return 'cancelled';
  end if;
  insert into public.cancel_requests (game_id, from_user) values (p_game, auth.uid())
    on conflict (game_id) do update set from_user = excluded.from_user, status = 'pending', created_at = now();
  return 'requested';
end $$;

create or replace function public.respond_cancel(p_game uuid, p_accept boolean) returns text
language plpgsql security definer set search_path = public as $$
declare g public.games; r public.cancel_requests;
begin
  select * into g from public.games where id = p_game;
  if g.id is null or auth.uid() not in (g.white, g.black) then raise exception 'Not your game'; end if;
  select * into r from public.cancel_requests where game_id = p_game and status = 'pending';
  if r.game_id is null or r.from_user = auth.uid() then raise exception 'No cancel request to answer'; end if;
  if g.status <> 'active' then raise exception 'This match is already over'; end if;
  if p_accept then perform public.do_cancel(p_game); return 'cancelled'; end if;
  update public.cancel_requests set status = 'declined' where game_id = p_game;
  return 'declined';
end $$;

revoke execute on function public.do_cancel(uuid) from public, anon, authenticated;
revoke execute on function public.request_cancel(uuid), public.respond_cancel(uuid, boolean) from public, anon;
grant execute on function public.request_cancel(uuid), public.respond_cancel(uuid, boolean) to authenticated;

-- cancelled matches don't count anywhere
create or replace function public.server_unlocks(uid uuid) returns text[]
language sql stable security definer set search_path = public as $$
  with ev as (
    select e.game_id, e.seq, e.type, e.player, e.payload, (case when g.white = uid then 0 else 1 end) me,
           sum(case when e.type = 'gamestart' then 1 else 0 end) over (partition by e.game_id order by e.seq) gno
    from public.game_events e join public.games g on g.id = e.game_id
    where uid in (g.white, g.black) and g.status <> 'abandoned'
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
      where e.type = 'gameover' and uid in (g.white, g.black) and g.status <> 'abandoned'
      order by e.created_at desc limit 5) t;

    -- doubles over the last 40 rolls
    select avg(case when (d->>0) = (d->>1) then 1.0 else 0 end), count(*) into dbl, nrolls from (
      select e.payload->'dice' d from public.game_events e join public.games g on g.id = e.game_id
      where e.type = 'turn' and not coalesce((e.payload->>'opening')::boolean, false)
        and e.player = (case when g.white = uid then 0 else 1 end) and uid in (g.white, g.black) and g.status <> 'abandoned'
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
    if n5 >= 3 and luck5 >= 4 then b := b || jsonb_build_object('id', 'lucky', 'icon', '🍀', 'name', 'Lucky Bastard', 'desc', format('Dice handed them +%s points in the last %s games', round(luck5, 1), n5)); end if;
    if nrolls >= 30 and dbl >= 0.3 then b := b || jsonb_build_object('id', 'doubles', 'icon', '🎲', 'name', 'Doubles Machine', 'desc', format('%s%% doubles in the last %s rolls (normal is 17%%)', round(dbl * 100), nrolls)); end if;
    if n5 >= 3 and luck5 <= -4 then b := b || jsonb_build_object('id', 'cursed', 'icon', '🌧️', 'name', 'Cursed Dice', 'desc', format('Dice cost them %s points in the last %s games', round(-luck5, 1), n5)); end if;
    if n5 >= 3 and nall >= 8 and acc5 <= base - 10 then b := b || jsonb_build_object('id', 'off', 'icon', '🥴', 'name', 'Off Night', 'desc', format('Last %s games %s%% accuracy vs usual %s%%', n5, round(acc5), round(base))); end if;

    user_id := uid; skill := case when n20 >= 3 then round(acc20)::int end; skill_games := n20;
    baseline := case when nall >= 3 then round(base)::int end; badges := b;
    return next;
  end loop;
end $$;

create or replace function public.admin_stats(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  since timestamptz := date_trunc('day', now()) - make_interval(days => greatest(1, least(p_days, 365)) - 1);
  out jsonb;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and is_admin) then raise exception 'Admins only'; end if;
  with days as (select generate_series(since::date, now()::date, '1 day')::date d)
  select jsonb_build_object(
    'generated_at', now(),
    'days', p_days,
    'totals', jsonb_build_object(
      'members', (select count(*) from profiles),
      'online_now', (select count(*) from profiles where last_seen > now() - interval '2 minutes'),
      'active_1d', (select count(*) from profiles where last_seen > now() - interval '1 day'),
      'active_7d', (select count(*) from profiles where last_seen > now() - interval '7 days'),
      'active_30d', (select count(*) from profiles where last_seen > now() - interval '30 days'),
      'matches_total', (select count(*) from games where status <> 'abandoned'),
      'matches_cancelled', (select count(*) from games where status = 'abandoned'),
      'matches_finished', (select count(*) from games where status = 'finished'),
      'matches_live', (select count(*) from games where status = 'active' and updated_at > now() - interval '15 minutes'),
      'matches_stale', (select count(*) from games where status = 'active' and updated_at <= now() - interval '15 minutes'),
      'games_played', (select count(*) from game_events e join games g on g.id = e.game_id where e.type = 'gameover' and g.status <> 'abandoned'),
      'rated_share', (select round(100.0 * avg(case when rated then 1 else 0 end)) from games where status <> 'abandoned'),
      'avg_match_len', (select round(avg(match_to)::numeric, 1) from games where status <> 'abandoned'),
      'avg_turns_per_game', (select round(avg(n)::numeric, 1) from (select g.id, count(*) filter (where e.type = 'turn')::numeric / nullif(count(*) filter (where e.type = 'gameover'), 0) n
                               from games g join game_events e on e.game_id = g.id where g.status = 'finished' group by g.id) t),
      'avg_match_minutes', (select round(avg(extract(epoch from updated_at - created_at) / 60)::numeric, 1) from games where status = 'finished'),
      'friendships', (select count(*) from friendships where status = 'accepted'),
      'pending_requests', (select count(*) from friendships where status = 'pending'),
      'private_members', (select count(*) from profiles where private),
      'alerts_off', (select count(*) from profiles where not match_alerts),
      'chat_messages', (select count(*) from game_messages),
      'invites_created', (select count(*) from invites),
      'invite_joins', (select coalesce(sum(uses), 0) from invites),
      'challenges', (select jsonb_object_agg(status, n) from (select status, count(*) n from challenges group by status) c),
      'seats', (select jsonb_build_object('posted', count(*), 'filled', count(*) filter (where game_id is not null),
                  'quick', count(*) filter (where kind = 'quick'), 'quick_filled', count(*) filter (where kind = 'quick' and game_id is not null)) from open_seats),
      'vs_computer_games', (select count(*) from app_events where name = 'ai_game_end'),
      'reviews_opened', (select count(*) from app_events where name = 'review_open')
    ),
    'daily', (select jsonb_agg(jsonb_build_object(
        'd', d,
        'signups', (select count(*) from profiles where created_at::date = d),
        'active', (select count(distinct user_id) from app_events where created_at::date = d),
        'opens', (select count(*) from app_events where name = 'app_open' and created_at::date = d),
        'matches', (select count(*) from games where created_at::date = d and status <> 'abandoned'),
        'games', (select count(*) from game_events e join games g on g.id = e.game_id where e.type = 'gameover' and e.created_at::date = d and g.status <> 'abandoned'),
        'ai_games', (select count(*) from app_events where name = 'ai_game_end' and created_at::date = d),
        'chats', (select count(*) from game_messages where created_at::date = d)
      ) order by d) from days),
    'hours', (select jsonb_agg(n order by h) from (select h, (select count(*) from game_events e where e.type = 'turn' and e.created_at > now() - interval '30 days'
                and extract(hour from e.created_at at time zone 'America/New_York') = h) n from generate_series(0, 23) h) x),
    'events', (select coalesce(jsonb_object_agg(name, n), '{}') from (select name, count(*) n from app_events where created_at >= since group by name) e),
    'ratings', (select jsonb_agg(jsonb_build_object('b', b, 'n', n) order by b) from (select (floor(rating / 50) * 50)::int b, count(*) n from profiles where rated_games > 0 group by 1) r),
    'members', (select jsonb_agg(m order by (m->>'last_seen') desc) from (select jsonb_build_object(
        'username', p.username, 'name', p.display_name, 'joined', p.created_at, 'last_seen', p.last_seen,
        'rating', round(p.rating), 'rated', p.rated_games, 'wins', p.wins, 'losses', p.losses, 'private', p.private,
        'invited_by', (select username from profiles i where i.id = p.invited_by),
        'friends', (select count(*) from friendships f where f.status = 'accepted' and p.id in (f.a, f.b)),
        'matches', (select count(*) from games g where p.id in (g.white, g.black) and g.status <> 'abandoned'),
        'ai_games', (select count(*) from app_events a where a.user_id = p.id and a.name = 'ai_game_end'),
        'opens', (select count(*) from app_events a where a.user_id = p.id and a.name = 'app_open')
      ) m from profiles p) mm)
  ) into out;
  return out;
end $$;
