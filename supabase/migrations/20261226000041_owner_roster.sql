-- same data as admin_people, sent as plain text under a different name (iPhone kept dropping admin_people replies)
create or replace function public.owner_roster() returns text
language plpgsql stable security definer set search_path to 'public' as $$
begin return public.admin_people()::text; end $$;
revoke all on function public.owner_roster() from public, anon;
grant execute on function public.owner_roster() to authenticated;
