-- members can only ask about relationships they are part of (server calls have no auth.uid and are unaffected)
create or replace function public.is_blocked(x uuid, y uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (auth.uid() is null or auth.uid() in (x, y))
    and exists (select 1 from public.friendships where a = least(x, y) and b = greatest(x, y) and status = 'blocked');
$$;
create or replace function public.are_friends(x uuid, y uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (auth.uid() is null or auth.uid() in (x, y))
    and exists (select 1 from public.friendships where a = least(x, y) and b = greatest(x, y) and status = 'accepted');
$$;
