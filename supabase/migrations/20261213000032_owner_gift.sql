-- the owner can gift any board, checkers, dice or cube from a player's card
create or replace function public.owner_gift(p_to uuid, p_item text, p_note text default null) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and is_admin) then raise exception 'Owner only'; end if;
  if p_item !~ '^(board|checkers|dice|cube):[a-z0-9_]+$' then raise exception 'Unknown item'; end if;
  if exists (select 1 from public.item_grants where user_id = p_to and item = p_item) then return false; end if;
  insert into public.item_grants (user_id, item, note) values (p_to, p_item, nullif(trim(coalesce(p_note, '')), ''));
  return true;
end $$;
revoke all on function public.owner_gift(uuid, text, text) from public, anon;
grant execute on function public.owner_gift(uuid, text, text) to authenticated;
