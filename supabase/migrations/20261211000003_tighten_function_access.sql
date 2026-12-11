-- pair() helper from an earlier draft: not callable by clients
create or replace function public.pair(x uuid, y uuid, out a uuid, out b uuid) language sql immutable set search_path = public as $$
  select least(x, y), greatest(x, y);
$$;
revoke execute on function public.pair(uuid, uuid) from public, anon, authenticated;
