-- Defense in depth on top of row-level security.

-- 1. Signed-out visitors get nothing from the tables; signed-in users only the exact writes the app needs.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from anon;

revoke insert, update, delete, truncate, trigger, references on all tables in schema public from authenticated;
grant insert on public.app_events, public.game_messages, public.game_reviews to authenticated;
grant delete on public.invites to authenticated;
-- profiles: only these columns can be edited directly (username changes go through update_username)
grant update (display_name, avatar, private, match_alerts) on public.profiles to authenticated;
grant usage on sequence public.app_events_id_seq, public.game_messages_id_seq to authenticated;

-- 2. Rating farming: at most 5 rated matches per pair of players in 24 hours; extra matches still count as wins and
-- losses but don't move ratings.
create or replace function public.limit_pair_rating() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'finished' and old.status <> 'finished' and new.rated then
    if (select count(*) from public.games g where g.id <> new.id and g.status = 'finished' and g.rated
          and g.updated_at > now() - interval '24 hours'
          and ((g.white = new.white and g.black = new.black) or (g.white = new.black and g.black = new.white))) >= 5 then
      new.rated := false;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists limit_pair_rating on public.games;
create trigger limit_pair_rating before update on public.games for each row execute function public.limit_pair_rating();
revoke execute on function public.limit_pair_rating() from public, anon, authenticated;

-- 3. Chat and event spam limits
create or replace function public.event_rate_limit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.app_events where user_id = new.user_id and created_at > now() - interval '1 minute') >= 60 then
    return null; -- silently drop floods
  end if;
  return new;
end $$;
drop trigger if exists event_rate_limit on public.app_events;
create trigger event_rate_limit before insert on public.app_events for each row execute function public.event_rate_limit();

-- dice secrets are readable only by the server
revoke all on public.game_secrets, public.challenge_secrets, public.seat_secrets from authenticated, anon;
