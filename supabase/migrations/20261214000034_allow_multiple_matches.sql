-- players may have several matches going at once: a match in progress no longer blocks a challenge,
-- and a new challenge only replaces your earlier pending one to the same player
CREATE OR REPLACE FUNCTION public.send_challenge(p_to uuid, p_match_to integer, p_rated boolean, p_seed text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions'
AS $function$
declare me uuid := auth.uid(); cid uuid; secret text := encode(gen_random_bytes(32), 'hex'); tp boolean; tname text;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  select private, display_name into tp, tname from public.profiles where id = p_to;
  if tp is null or p_to = me then raise exception 'No player found'; end if;
  if public.is_blocked(me, p_to) then raise exception 'You can''t challenge this player'; end if;
  if tp and not public.are_friends(me, p_to) then raise exception 'This player only takes challenges from friends'; end if;
  if p_match_to not in (0, 1, 3, 5, 7, 9, 11, 13, 15, 17, 21, 25) then raise exception 'Invalid match length'; end if;
  if p_seed is null or length(p_seed) < 8 or length(p_seed) > 128 then raise exception 'Invalid seed'; end if;
  update public.challenges set status = 'cancelled' where from_user = me and to_user = p_to and status = 'pending';
  insert into public.challenges (from_user, to_user, match_to, rated, seed_hash, from_seed)
    values (me, p_to, p_match_to, coalesce(p_rated, true), encode(digest(secret, 'sha256'), 'hex'), p_seed)
    returning id into cid;
  insert into public.challenge_secrets values (cid, secret);
  return cid;
end $function$;
