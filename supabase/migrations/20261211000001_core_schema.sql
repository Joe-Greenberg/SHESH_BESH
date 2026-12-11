create extension if not exists citext with schema extensions;
create extension if not exists pgcrypto with schema extensions;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username extensions.citext unique not null check (username::text ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null check (char_length(display_name) between 1 and 24),
  avatar jsonb not null default '{"a":"fox"}' check (pg_column_size(avatar) < 60000),
  rating numeric(7,2) not null default 1500,
  rated_games int not null default 0,
  wins int not null default 0,
  losses int not null default 0,
  invited_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.invites (
  code text primary key default encode(extensions.gen_random_bytes(5), 'hex'),
  created_by uuid references public.profiles(id) on delete cascade,
  max_uses int not null default 5,
  uses int not null default 0,
  expires_at timestamptz not null default now() + interval '14 days',
  created_at timestamptz not null default now()
);

create table public.friendships (
  a uuid not null references public.profiles(id) on delete cascade,
  b uuid not null references public.profiles(id) on delete cascade,
  status text not null check (status in ('pending','accepted','blocked')),
  requested_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (a, b),
  check (a < b)
);

create table public.challenges (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references public.profiles(id) on delete cascade,
  to_user uuid not null references public.profiles(id) on delete cascade,
  match_to int not null default 0 check (match_to between 0 and 25),
  clock boolean not null default false,
  rated boolean not null default true,
  seed_hash text not null,
  from_seed text not null,
  status text not null default 'pending' check (status in ('pending','accepted','declined','cancelled','expired')),
  game_id uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 minutes'
);
create table public.challenge_secrets (
  challenge_id uuid primary key references public.challenges(id) on delete cascade,
  server_seed text not null
);

create table public.games (
  id uuid primary key default gen_random_uuid(),
  white uuid not null references public.profiles(id),
  black uuid not null references public.profiles(id),
  match_to int not null default 0,
  rated boolean not null default true,
  clock boolean not null default false,
  status text not null default 'active' check (status in ('active','finished','abandoned')),
  state jsonb not null,
  version int not null default 0,
  seed_hash text not null,
  client_seeds jsonb not null,
  server_seed text,
  winner int,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.game_secrets (
  game_id uuid primary key references public.games(id) on delete cascade,
  server_seed text not null
);
create table public.game_events (
  id bigserial primary key,
  game_id uuid not null references public.games(id) on delete cascade,
  seq int not null,
  type text not null,
  player int,
  payload jsonb,
  created_at timestamptz not null default now(),
  unique (game_id, seq)
);
create table public.rating_history (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  game_id uuid references public.games(id) on delete set null,
  before numeric(7,2) not null,
  after numeric(7,2) not null,
  created_at timestamptz not null default now()
);

create index on public.challenges (to_user, status);
create index on public.challenges (from_user, status);
create index on public.games (white, status);
create index on public.games (black, status);
create index on public.game_events (game_id, seq);
create index on public.rating_history (user_id, created_at);
create index on public.friendships (b);

alter table public.profiles enable row level security;
alter table public.invites enable row level security;
alter table public.friendships enable row level security;
alter table public.challenges enable row level security;
alter table public.challenge_secrets enable row level security;
alter table public.games enable row level security;
alter table public.game_secrets enable row level security;
alter table public.game_events enable row level security;
alter table public.rating_history enable row level security;

create policy "update own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "see own invites" on public.invites for select to authenticated using (created_by = (select auth.uid()));
create policy "delete own invites" on public.invites for delete to authenticated using (created_by = (select auth.uid()));
create policy "see own friendships" on public.friendships for select to authenticated using ((select auth.uid()) in (a, b));
create policy "see own challenges" on public.challenges for select to authenticated using ((select auth.uid()) in (from_user, to_user));
create policy "players see their games" on public.games for select to authenticated using ((select auth.uid()) in (white, black));
create policy "players see game events" on public.game_events for select to authenticated
  using (exists (select 1 from public.games g where g.id = game_id and (select auth.uid()) in (g.white, g.black)));

-- users may edit their name and avatar, not their rating or record
create or replace function public.protect_profile() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated','anon') then
    new.rating := old.rating; new.rated_games := old.rated_games; new.wins := old.wins; new.losses := old.losses;
    new.invited_by := old.invited_by; new.created_at := old.created_at; new.id := old.id;
  end if;
  return new;
end $$;
create trigger protect_profile before update on public.profiles for each row execute function public.protect_profile();

alter publication supabase_realtime add table public.games, public.challenges, public.friendships;
