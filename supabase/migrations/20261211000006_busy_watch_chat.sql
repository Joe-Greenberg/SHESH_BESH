-- Busy players, watching live matches, and in-game chat.

-- a player in a live match can't be challenged until it ends (a match idle for 15 minutes no longer counts)
create or replace function public.in_live_match(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.games where status = 'active' and (white = p or black = p)
                 and updated_at > now() - interval '15 minutes');
$$;

create or replace function public.send_challenge(p_to uuid, p_match_to int, p_rated boolean, p_seed text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare me uuid := auth.uid(); cid uuid; secret text := encode(gen_random_bytes(32), 'hex'); tp boolean; tname text;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  select private, display_name into tp, tname from public.profiles where id = p_to;
  if tp is null or p_to = me then raise exception 'No player found'; end if;
  if public.is_blocked(me, p_to) then raise exception 'You can''t challenge this player'; end if;
  if tp and not public.are_friends(me, p_to) then raise exception 'This player only takes challenges from friends'; end if;
  if public.in_live_match(p_to) then raise exception '% is in a match right now. Try again when it ends.', tname; end if;
  if p_match_to not in (0, 1, 3, 5, 7, 9, 11, 13, 15, 17, 21, 25) then raise exception 'Invalid match length'; end if;
  if p_seed is null or length(p_seed) < 8 or length(p_seed) > 128 then raise exception 'Invalid seed'; end if;
  update public.challenges set status = 'cancelled' where from_user = me and status = 'pending';
  insert into public.challenges (from_user, to_user, match_to, rated, seed_hash, from_seed)
    values (me, p_to, p_match_to, coalesce(p_rated, true), encode(digest(secret, 'sha256'), 'hex'), p_seed)
    returning id into cid;
  insert into public.challenge_secrets values (cid, secret);
  return cid;
end $$;

-- members can watch live and finished matches unless a player is private (then only that player's friends)
create or replace function public.can_watch(w uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() in (w, b) or (public.is_member() and not exists (
    select 1 from public.profiles p where p.id in (w, b) and p.private and not public.are_friends(auth.uid(), p.id)
  ) and not public.is_blocked(auth.uid(), w) and not public.is_blocked(auth.uid(), b));
$$;
drop policy if exists "players see their games" on public.games;
create policy "members watch games" on public.games for select to authenticated using (public.can_watch(white, black));

-- in-game chat: players write, players and watchers read
create table if not exists public.game_messages (
  id bigserial primary key,
  game_id uuid not null references public.games(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 200),
  created_at timestamptz not null default now()
);
create index if not exists game_messages_game on public.game_messages (game_id, id);
alter table public.game_messages enable row level security;
create policy "read chat of games you can see" on public.game_messages for select to authenticated
  using (exists (select 1 from public.games g where g.id = game_id));
create policy "players send chat" on public.game_messages for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.games g where g.id = game_id and (select auth.uid()) in (g.white, g.black)));

create or replace function public.chat_rate_limit() returns trigger language plpgsql set search_path = public as $$
begin
  if (select count(*) from public.game_messages where user_id = new.user_id and created_at > now() - interval '10 seconds') >= 5 then
    raise exception 'Slow down a little';
  end if;
  return new;
end $$;
create trigger chat_rate_limit before insert on public.game_messages for each row execute function public.chat_rate_limit();

alter publication supabase_realtime add table public.game_messages;

revoke execute on function public.in_live_match(uuid), public.can_watch(uuid, uuid), public.send_challenge(uuid, int, boolean, text) from public, anon;
grant execute on function public.in_live_match(uuid), public.can_watch(uuid, uuid), public.send_challenge(uuid, int, boolean, text) to authenticated;
