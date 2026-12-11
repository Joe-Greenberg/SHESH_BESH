-- Brighton board: a Founder-tier board only admins own
create or replace function public.my_unlocks() returns text[]
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member() then return '{}'; end if;
  return public.server_unlocks(auth.uid())
    || case when exists (select 1 from public.profiles where id = auth.uid() and is_admin) then array['brighton'] else '{}'::text[] end;
end $$;

create or replace function public.set_equip(p_board text, p_checkers text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u text[]; need jsonb := '{
  "board": {"walnut": null, "tournament": null, "midnight": null, "marble": "wins5", "gold": "strong3", "neon": "games10", "kitchen": "loss5", "casino": "cube8", "brighton": "brighton"},
  "checkers": {"classic": null, "ruby": null, "gold": "gammon", "diamond": "bg", "chips": "takewin", "caps": "acc80", "ducks": "blunder3"}
}'; b text; c text;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  u := public.my_unlocks();
  b := case when need->'board' ? p_board and (need->'board'->>p_board is null or need->'board'->>p_board = any(u)) then p_board else 'walnut' end;
  c := case when need->'checkers' ? p_checkers and (need->'checkers'->>p_checkers is null or need->'checkers'->>p_checkers = any(u)) then p_checkers else 'classic' end;
  update public.profiles set equip = jsonb_build_object('board', b, 'checkers', c) where id = auth.uid();
  return jsonb_build_object('board', b, 'checkers', c);
end $$;
