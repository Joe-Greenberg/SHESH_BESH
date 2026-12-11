-- Let a member change their own @username (3-20 chars: a-z, 0-9, underscore; unique).
create or replace function public.update_username(p_username text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare u text := lower(trim(p_username));
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if u !~ '^[a-z0-9_]{3,20}$' then raise exception 'Username: 3-20 letters, numbers or _'; end if;
  if exists (select 1 from profiles where lower(username) = u and id <> auth.uid()) then
    raise exception 'That username is taken';
  end if;
  update profiles set username = u where id = auth.uid();
end;
$$;
revoke all on function public.update_username(text) from public, anon;
grant execute on function public.update_username(text) to authenticated;
