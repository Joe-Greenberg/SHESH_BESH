-- One shared analysis summary per game of a match, so both players see the same accuracy and luck numbers.
-- Stored in board order: index 0 = white, 1 = black. The first player to finish analysing writes it.
create table if not exists public.game_reviews (
  game_id uuid not null references public.games(id) on delete cascade,
  game_no int not null,
  summary jsonb not null check (pg_column_size(summary) < 20000),
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (game_id, game_no)
);
alter table public.game_reviews enable row level security;
create policy "read reviews of games you can see" on public.game_reviews for select to authenticated
  using (exists (select 1 from public.games g where g.id = game_id));
create policy "players write the first review" on public.game_reviews for insert to authenticated
  with check (created_by = (select auth.uid()) and exists (
    select 1 from public.games g where g.id = game_id and (select auth.uid()) in (g.white, g.black)));
