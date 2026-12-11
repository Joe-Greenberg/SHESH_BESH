-- removed members no longer show in the player list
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
    where p.id <> me and not p.banned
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
