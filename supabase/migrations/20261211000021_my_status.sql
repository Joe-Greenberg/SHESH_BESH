-- lets the app tell a removed member why they can't get in
create or replace function public.my_status() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select case when banned then 'removed' else 'member' end from public.profiles where id = auth.uid()), 'none');
$$;
revoke execute on function public.my_status() from public, anon;
grant execute on function public.my_status() to authenticated;
