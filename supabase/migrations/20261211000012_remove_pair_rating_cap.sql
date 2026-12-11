-- every match counts toward ratings when Rated is on: remove the per-pair cap
drop trigger if exists limit_pair_rating on public.games;
drop function if exists public.limit_pair_rating();
