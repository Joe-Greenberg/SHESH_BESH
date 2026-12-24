-- a message the owner can attach to a removal; the removed player sees it when they open the app
alter table public.profiles add column if not exists ban_reason text;
create or replace function public.my_ban_reason() returns text
language sql stable security definer set search_path to 'public' as $$
  select ban_reason from public.profiles where id = auth.uid() and banned;
$$;
grant execute on function public.my_ban_reason() to authenticated;
