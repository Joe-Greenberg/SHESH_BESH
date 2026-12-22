-- anyone who can watch a match can read its move log (Fair game proof and Replay & coach for watchers)
create policy "watchers see game events" on public.game_events for select to authenticated
using (exists (select 1 from public.games g where g.id = game_events.game_id and public.can_watch(g.white, g.black)));
