-- Nackgammon and Hypergammon online: the game type travels with the challenge into the match
alter table public.challenges add column if not exists variant text not null default 'standard' check (variant in ('standard','nack','hyper'));
alter table public.games add column if not exists variant text not null default 'standard' check (variant in ('standard','nack','hyper'));

create or replace function public.send_challenge(p_to uuid, p_match_to integer, p_rated boolean, p_seed text, p_variant text)
 returns uuid language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare cid uuid;
begin
  if coalesce(p_variant, 'standard') not in ('standard','nack','hyper') then raise exception 'Unknown game type'; end if;
  cid := public.send_challenge(p_to, p_match_to, p_rated, p_seed);
  update public.challenges set variant = coalesce(p_variant, 'standard') where id = cid;
  return cid;
end $function$;
revoke all on function public.send_challenge(uuid, integer, boolean, text, text) from public, anon;
grant execute on function public.send_challenge(uuid, integer, boolean, text, text) to authenticated;
