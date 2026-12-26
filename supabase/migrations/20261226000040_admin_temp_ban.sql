-- temporary ban: keeps them signed in so they see the owner's message on a lock screen; the message is kept when lifted so it can be switched back on
create or replace function public.admin_temp_ban(p_user uuid, p_on boolean, p_reason text default null) returns void
language plpgsql security definer set search_path to 'public', 'auth' as $$
begin
  perform public.assert_admin();
  if p_user = auth.uid() then raise exception 'You can''t ban yourself'; end if;
  if exists (select 1 from public.profiles where id = p_user and is_admin) then raise exception 'Can''t ban an admin'; end if;
  update public.profiles set banned = p_on, ban_reason = coalesce(nullif(trim(p_reason), ''), ban_reason) where id = p_user;
  if not p_on then update auth.users set banned_until = null where id = p_user; end if;
end $$;
create or replace function public.admin_get_ban(p_user uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
begin perform public.assert_admin(); return (select ban_reason from public.profiles where id = p_user); end $$;
revoke all on function public.admin_temp_ban(uuid, boolean, text) from public, anon;
revoke all on function public.admin_get_ban(uuid) from public, anon;
grant execute on function public.admin_temp_ban(uuid, boolean, text) to authenticated;
grant execute on function public.admin_get_ban(uuid) to authenticated;
