-- Gifted items: the owner can give any board or checker set to a member (added directly in the database).
create table if not exists public.item_grants (
  user_id uuid not null references public.profiles(id) on delete cascade,
  item text not null check (item ~ '^(board|checkers|dice|cube):[a-z0-9_]{1,32}$'),
  granted_at timestamptz not null default now(),
  note text,
  primary key (user_id, item)
);
alter table public.item_grants enable row level security;
revoke all on public.item_grants from anon, authenticated;

create or replace function public.my_grants() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(item), '{}') from public.item_grants where user_id = auth.uid() and public.is_member();
$$;
revoke execute on function public.my_grants() from public, anon;
grant execute on function public.my_grants() to authenticated;

create or replace function public.set_equip(p_board text, p_checkers text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u text[]; g text[]; need jsonb := '{
  "board": {"walnut": null, "tournament": null, "midnight": null, "marble": "wins5", "gold": "strong3", "neon": "games10", "kitchen": "loss5", "casino": "cube8", "brighton": "brighton", "brightonlogo": "brighton"},
  "checkers": {"classic": null, "ruby": null, "gold": "gammon", "diamond": "bg", "chips": "takewin", "caps": "acc80", "ducks": "blunder3"}
}'; b text; c text;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  u := public.my_unlocks(); g := public.my_grants();
  b := case when ('board:' || p_board) = any(g)
              or (need->'board' ? p_board and (need->'board'->>p_board is null or need->'board'->>p_board = any(u))) then p_board else 'walnut' end;
  c := case when ('checkers:' || p_checkers) = any(g)
              or (need->'checkers' ? p_checkers and (need->'checkers'->>p_checkers is null or need->'checkers'->>p_checkers = any(u))) then p_checkers else 'classic' end;
  update public.profiles set equip = jsonb_build_object('board', b, 'checkers', c) where id = auth.uid();
  return jsonb_build_object('board', b, 'checkers', c);
end $$;
