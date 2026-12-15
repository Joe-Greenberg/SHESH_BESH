-- watchers of an active match can post in its chat (members only, not if either player blocked them)
create policy "watchers send chat" on public.game_messages for insert to authenticated
with check (
  user_id = (select auth.uid())
  and public.is_member()
  and exists (
    select 1 from public.games g
    where g.id = game_messages.game_id and g.status = 'active'
      and not public.is_blocked((select auth.uid()), g.white)
      and not public.is_blocked((select auth.uid()), g.black)
  )
);
