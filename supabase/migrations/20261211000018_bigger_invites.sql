-- invite links: 25 joins over 30 days for members, 500 over a year for admins; existing links upgraded
create or replace function public.create_invite() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare c text; adm boolean;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  select is_admin into adm from public.profiles where id = auth.uid();
  select code into c from public.invites where created_by = auth.uid() and uses < max_uses and expires_at > now() + interval '3 days' order by created_at desc limit 1;
  if c is not null then return c; end if;
  insert into public.invites (created_by, max_uses, expires_at)
    values (auth.uid(), case when adm then 500 else 25 end, now() + case when adm then interval '1 year' else interval '30 days' end)
    returning code into c;
  return c;
end $$;
update public.invites i set max_uses = case when p.is_admin then 500 else greatest(i.max_uses, 25) end,
  expires_at = greatest(i.expires_at, now() + case when p.is_admin then interval '1 year' else interval '30 days' end)
from public.profiles p where p.id = i.created_by;
