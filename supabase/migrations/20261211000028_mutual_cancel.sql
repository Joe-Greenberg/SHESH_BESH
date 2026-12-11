-- Mutual cancel: either player asks, the other accepts. A cancelled match is marked 'abandoned' and doesn't count
-- toward ratings, records, badges, unlocks or owner metrics.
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

