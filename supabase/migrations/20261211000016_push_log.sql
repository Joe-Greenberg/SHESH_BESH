-- when each person last got a given kind of notification, so "your turn" alerts don't fire on every move
create table if not exists public.push_log (user_id uuid not null references public.profiles(id) on delete cascade, tag text not null, sent_at timestamptz not null default now(), primary key (user_id, tag));
alter table public.push_log enable row level security;
revoke all on public.push_log from anon, authenticated;
