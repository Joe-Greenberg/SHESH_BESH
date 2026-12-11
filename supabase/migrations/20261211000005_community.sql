-- Community: private profiles, player directory, friends of friends, open games and quick match.

alter table public.profiles
  add column if not exists private boolean not null default false,
  add column if not exists match_alerts boolean not null default false,
  add column if not exists last_seen timestamptz not null default now();

-- the record, rating and invite fields stay server-only; last_seen goes through touch()
create or replace function public.protect_profile() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated','anon') then
    new.rating := old.rating; new.rated_games := old.rated_games; new.wins := old.wins; new.losses := old.losses;
    new.invited_by := old.invited_by; new.created_at := old.created_at; new.id := old.id; new.last_seen := old.last_seen;
  end if;
  return new;
end $$;

create or replace function public.is_blocked(x uuid, y uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.friendships where a = least(x, y) and b = greatest(x, y) and status = 'blocked');
$$;
create or replace function public.are_friends(x uuid, y uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.friendships where a = least(x, y) and b = greatest(x, y) and status = 'accepted');
$$;

-- Who can read a profile: yourself; anyone not private (unless blocked); private people only by those
-- already connected to them (a friendship or request, a challenge, or a game together).
create or replace function public.can_see(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p = auth.uid() or exists (
    select 1 from public.profiles t where t.id = p and (
      (not t.private and not public.is_blocked(auth.uid(), p))
      or exists (select 1 from public.friendships f where f.a = least(auth.uid(), p) and f.b = greatest(auth.uid(), p) and f.status <> 'blocked')
      or exists (select 1 from public.challenges c where (c.from_user = auth.uid() and c.to_user = p) or (c.from_user = p and c.to_user = auth.uid()))
      or exists (select 1 from public.games g where (g.white = auth.uid() and g.black = p) or (g.white = p and g.black = auth.uid()))
    ));
$$;

drop policy if exists "profiles readable by members" on public.profiles;
create policy "profiles readable by members" on public.profiles for select to authenticated
  using (public.is_member() and public.can_see(id));

create or replace function public.touch() returns void
language sql security definer set search_path = public as $$
  update public.profiles set last_seen = now() where id = auth.uid();
$$;

-- Player list. scope: 'all' (everyone visible), 'fof' (friends of your friends). Private players never appear,
-- except your own friends. rel: friend | sent | received | none.
create or replace function public.player_directory(p_q text default '', p_scope text default 'all', p_limit int default 60)
returns table (id uuid, username text, display_name text, avatar jsonb, rating numeric, rated_games int, wins int, losses int,
               last_seen timestamptz, rel text, mutual int)
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); q text := lower(trim(coalesce(p_q, '')));
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  return query
  with mine as (
    select case when f.a = me then f.b else f.a end as fid, f.status, f.requested_by
    from public.friendships f where me in (f.a, f.b)
  ), myf as (select fid from mine where status = 'accepted'),
  dir as (
    select p.id, p.username::text as username, p.display_name, p.avatar, p.rating, p.rated_games, p.wins, p.losses, p.last_seen,
      coalesce((select case when m.status = 'accepted' then 'friend' when m.requested_by = me then 'sent' else 'received' end
                from mine m where m.fid = p.id and m.status <> 'blocked'), 'none') as rel,
      (select count(*)::int from myf join public.friendships f2
         on f2.status = 'accepted' and ((f2.a = myf.fid and f2.b = p.id) or (f2.b = myf.fid and f2.a = p.id))) as mutual
    from public.profiles p
    where p.id <> me
      and not exists (select 1 from mine m where m.fid = p.id and m.status = 'blocked')
      and (not p.private or exists (select 1 from myf where myf.fid = p.id))
      and (q = '' or p.username::text like q || '%' or lower(p.display_name) like '%' || q || '%')
  )
  select r.* from dir r
  where p_scope <> 'fof' or (r.mutual > 0 and r.rel <> 'friend')
  order by case when p_scope = 'fof' then r.mutual else 0 end desc,
    r.last_seen > now() - interval '2 minutes' desc, r.last_seen desc, r.rating desc
  limit least(greatest(p_limit, 1), 200);
end $$;

-- friend requests: by exact username (works for private players too) or by id from the player list
create or replace function public._friend_request(me uuid, other uuid) returns text
language plpgsql security definer set search_path = public as $$
declare f public.friendships; pa uuid := least(me, other); pb uuid := greatest(me, other);
begin
  if other = me then raise exception 'That''s you'; end if;
  select * into f from public.friendships where a = pa and b = pb;
  if found then
    if f.status = 'accepted' then return 'already friends'; end if;
    if f.status = 'blocked' then raise exception 'Can''t add this player'; end if;
    if f.requested_by <> me then update public.friendships set status = 'accepted' where a = pa and b = pb; return 'accepted'; end if;
    return 'pending';
  end if;
  insert into public.friendships (a, b, status, requested_by) values (pa, pb, 'pending', me);
  return 'sent';
end $$;
revoke execute on function public._friend_request(uuid, uuid) from public, anon, authenticated;

create or replace function public.friend_request(p_username text) returns text
language plpgsql security definer set search_path = public as $$
declare other uuid;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  select id into other from public.profiles where username = lower(trim(p_username));
  if other is null then raise exception 'No player with that username'; end if;
  return public._friend_request(auth.uid(), other);
end $$;

create or replace function public.friend_request_id(p_user uuid) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  if not public.can_see(p_user) then raise exception 'No player found'; end if;
  return public._friend_request(auth.uid(), p_user);
end $$;

-- challenge anyone you can see who isn't private; private players only by friends
create or replace function public.send_challenge(p_to uuid, p_match_to int, p_rated boolean, p_seed text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare me uuid := auth.uid(); cid uuid; secret text := encode(gen_random_bytes(32), 'hex'); tp boolean;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  select private into tp from public.profiles where id = p_to;
  if tp is null or p_to = me then raise exception 'No player found'; end if;
  if public.is_blocked(me, p_to) then raise exception 'You can''t challenge this player'; end if;
  if tp and not public.are_friends(me, p_to) then raise exception 'This player only takes challenges from friends'; end if;
  if p_match_to not in (0, 1, 3, 5, 7, 9, 11, 13, 15, 17, 21, 25) then raise exception 'Invalid match length'; end if;
  if p_seed is null or length(p_seed) < 8 or length(p_seed) > 128 then raise exception 'Invalid seed'; end if;
  update public.challenges set status = 'cancelled' where from_user = me and status = 'pending';
  insert into public.challenges (from_user, to_user, match_to, rated, seed_hash, from_seed)
    values (me, p_to, p_match_to, coalesce(p_rated, true), encode(digest(secret, 'sha256'), 'hex'), p_seed)
    returning id into cid;
  insert into public.challenge_secrets values (cid, secret);
  return cid;
end $$;

-- ----- open games (posted to the lobby) and quick match -----
create table if not exists public.open_seats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('open', 'quick')),
  match_to int not null default 0 check (match_to between 0 and 25),
  rated boolean not null default true,
  seed_hash text not null,
  from_seed text not null,
  status text not null default 'open' check (status in ('open', 'taken', 'cancelled')),
  game_id uuid,
  taken_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes'
);
create unique index if not exists open_seats_one_per_user on public.open_seats (user_id) where status = 'open';
create index if not exists open_seats_status on public.open_seats (status, expires_at);
create table if not exists public.seat_secrets (
  seat_id uuid primary key references public.open_seats(id) on delete cascade,
  server_seed text not null
);
alter table public.open_seats enable row level security;
alter table public.seat_secrets enable row level security;
create policy "see open seats" on public.open_seats for select to authenticated using (
  user_id = (select auth.uid())
  or (status = 'open' and public.is_member() and not public.is_blocked((select auth.uid()), user_id))
);
alter publication supabase_realtime add table public.open_seats;

-- server-only: atomically take a specific seat, or the best quick-match seat
create or replace function public.claim_seat(p_seat uuid, p_user uuid) returns public.open_seats
language sql security definer set search_path = public as $$
  update public.open_seats s set status = 'taken', taken_by = p_user
  where s.id = p_seat and s.status = 'open' and s.expires_at > now() and s.user_id <> p_user
    and not public.is_blocked(s.user_id, p_user)
  returning s.*;
$$;
create or replace function public.claim_quick(p_user uuid, p_match int) returns public.open_seats
language sql security definer set search_path = public as $$
  with c as (
    select s.id from public.open_seats s
    join public.profiles o on o.id = s.user_id
    join public.profiles me on me.id = p_user
    where s.status = 'open' and s.expires_at > now() and s.match_to = p_match and s.user_id <> p_user
      and o.last_seen > now() - interval '90 seconds'
      and not public.is_blocked(s.user_id, p_user)
    order by abs(o.rating - me.rating), s.created_at
    limit 1 for update of s skip locked
  )
  update public.open_seats s set status = 'taken', taken_by = p_user from c where s.id = c.id
  returning s.*;
$$;
revoke execute on function public.claim_seat(uuid, uuid), public.claim_quick(uuid, int) from public, anon, authenticated;

create or replace function public.cancel_seat() returns void
language sql security definer set search_path = public as $$
  update public.open_seats set status = 'cancelled' where user_id = auth.uid() and status = 'open';
$$;

revoke execute on function public.is_blocked(uuid, uuid), public.are_friends(uuid, uuid), public.can_see(uuid), public.touch(),
  public.player_directory(text, text, int), public.friend_request(text), public.friend_request_id(uuid),
  public.send_challenge(uuid, int, boolean, text), public.cancel_seat() from public, anon;
grant execute on function public.is_blocked(uuid, uuid), public.are_friends(uuid, uuid), public.can_see(uuid), public.touch(),
  public.player_directory(text, text, int), public.friend_request(text), public.friend_request_id(uuid),
  public.send_challenge(uuid, int, boolean, text), public.cancel_seat() to authenticated;
