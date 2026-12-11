-- Let a member change their own @username (3-20 chars: a-z, 0-9, underscore; unique).
create or replace function public.update_username(p_username text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare me uuid := auth.uid(); uname text := lower(trim(p_username));
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  if uname !~ '^[a-z0-9_]{3,20}$' then raise exception 'Usernames are 3-20 lowercase letters, numbers or underscores'; end if;
  if exists (select 1 from public.profiles where username = uname and id <> me) then raise exception 'That username is taken'; end if;
  update public.profiles set username = uname where id = me;
  return uname;
end $$;
revoke all on function public.update_username(text) from public, anon;
grant execute on function public.update_username(text) to authenticated;
