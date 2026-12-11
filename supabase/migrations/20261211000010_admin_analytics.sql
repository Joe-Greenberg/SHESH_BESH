-- Owner analytics: an admin flag, a light app-event log, and one admin-only function that returns every metric.

alter table public.profiles add column if not exists is_admin boolean not null default false;

create or replace function public.protect_profile() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated','anon') then
    new.rating := old.rating; new.rated_games := old.rated_games; new.wins := old.wins; new.losses := old.losses;
    new.invited_by := old.invited_by; new.created_at := old.created_at; new.id := old.id; new.last_seen := old.last_seen;
    new.is_admin := old.is_admin;
  end if;
  return new;
end $$;

-- the founder account (joined with the one-time founder invite) is the admin
update public.profiles set is_admin = true where invited_by is null;

create table if not exists public.app_events (
  id bigserial primary key,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  name text not null check (name in ('app_open','ai_game_start','ai_game_end','pp_game_start','review_open','quick_match','post_game',
    'take_game','challenge_sent','watch','chat_sent','friend_link','invite_link','shop_open','stats_open')),
  props jsonb check (props is null or pg_column_size(props) < 2000),
  created_at timestamptz not null default now()
);
create index if not exists app_events_time on public.app_events (created_at);
create index if not exists app_events_name_time on public.app_events (name, created_at);
alter table public.app_events enable row level security;
create policy "members log their own events" on public.app_events for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_member());

create or replace function public.admin_stats(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  since timestamptz := date_trunc('day', now()) - make_interval(days => greatest(1, least(p_days, 365)) - 1);
  out jsonb;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and is_admin) then raise exception 'Admins only'; end if;
  with days as (select generate_series(since::date, now()::date, '1 day')::date d)
  select jsonb_build_object(
    'generated_at', now(),
    'days', p_days,
    'totals', jsonb_build_object(
      'members', (select count(*) from profiles),
      'online_now', (select count(*) from profiles where last_seen > now() - interval '2 minutes'),
      'active_1d', (select count(*) from profiles where last_seen > now() - interval '1 day'),
      'active_7d', (select count(*) from profiles where last_seen > now() - interval '7 days'),
      'active_30d', (select count(*) from profiles where last_seen > now() - interval '30 days'),
      'matches_total', (select count(*) from games),
      'matches_finished', (select count(*) from games where status = 'finished'),
      'matches_live', (select count(*) from games where status = 'active' and updated_at > now() - interval '15 minutes'),
      'matches_stale', (select count(*) from games where status = 'active' and updated_at <= now() - interval '15 minutes'),
      'games_played', (select count(*) from game_events where type = 'gameover'),
      'rated_share', (select round(100.0 * avg(case when rated then 1 else 0 end)) from games),
      'avg_match_len', (select round(avg(match_to)::numeric, 1) from games),
      'avg_turns_per_game', (select round(avg(n)::numeric, 1) from (select g.id, count(*) filter (where e.type = 'turn')::numeric / nullif(count(*) filter (where e.type = 'gameover'), 0) n
                               from games g join game_events e on e.game_id = g.id where g.status = 'finished' group by g.id) t),
      'avg_match_minutes', (select round(avg(extract(epoch from updated_at - created_at) / 60)::numeric, 1) from games where status = 'finished'),
      'friendships', (select count(*) from friendships where status = 'accepted'),
      'pending_requests', (select count(*) from friendships where status = 'pending'),
      'private_members', (select count(*) from profiles where private),
      'alerts_off', (select count(*) from profiles where not match_alerts),
      'chat_messages', (select count(*) from game_messages),
      'invites_created', (select count(*) from invites),
      'invite_joins', (select coalesce(sum(uses), 0) from invites),
      'challenges', (select jsonb_object_agg(status, n) from (select status, count(*) n from challenges group by status) c),
      'seats', (select jsonb_build_object('posted', count(*), 'filled', count(*) filter (where game_id is not null),
                  'quick', count(*) filter (where kind = 'quick'), 'quick_filled', count(*) filter (where kind = 'quick' and game_id is not null)) from open_seats),
      'vs_computer_games', (select count(*) from app_events where name = 'ai_game_end'),
      'reviews_opened', (select count(*) from app_events where name = 'review_open')
    ),
    'daily', (select jsonb_agg(jsonb_build_object(
        'd', d,
        'signups', (select count(*) from profiles where created_at::date = d),
        'active', (select count(distinct user_id) from app_events where created_at::date = d),
        'opens', (select count(*) from app_events where name = 'app_open' and created_at::date = d),
        'matches', (select count(*) from games where created_at::date = d),
        'games', (select count(*) from game_events where type = 'gameover' and created_at::date = d),
        'ai_games', (select count(*) from app_events where name = 'ai_game_end' and created_at::date = d),
        'chats', (select count(*) from game_messages where created_at::date = d)
      ) order by d) from days),
    'hours', (select jsonb_agg(n order by h) from (select h, (select count(*) from game_events e where e.type = 'turn' and e.created_at > now() - interval '30 days'
                and extract(hour from e.created_at at time zone 'America/New_York') = h) n from generate_series(0, 23) h) x),
    'events', (select coalesce(jsonb_object_agg(name, n), '{}') from (select name, count(*) n from app_events where created_at >= since group by name) e),
    'ratings', (select jsonb_agg(jsonb_build_object('b', b, 'n', n) order by b) from (select (floor(rating / 50) * 50)::int b, count(*) n from profiles where rated_games > 0 group by 1) r),
    'members', (select jsonb_agg(m order by (m->>'last_seen') desc) from (select jsonb_build_object(
        'username', p.username, 'name', p.display_name, 'joined', p.created_at, 'last_seen', p.last_seen,
        'rating', round(p.rating), 'rated', p.rated_games, 'wins', p.wins, 'losses', p.losses, 'private', p.private,
        'invited_by', (select username from profiles i where i.id = p.invited_by),
        'friends', (select count(*) from friendships f where f.status = 'accepted' and p.id in (f.a, f.b)),
        'matches', (select count(*) from games g where p.id in (g.white, g.black)),
        'ai_games', (select count(*) from app_events a where a.user_id = p.id and a.name = 'ai_game_end'),
        'opens', (select count(*) from app_events a where a.user_id = p.id and a.name = 'app_open')
      ) m from profiles p) mm)
  ) into out;
  return out;
end $$;
revoke execute on function public.admin_stats(int) from public, anon;
grant execute on function public.admin_stats(int) to authenticated;
