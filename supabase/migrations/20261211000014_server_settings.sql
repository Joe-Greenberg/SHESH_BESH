-- Server-only settings (for example the push signing keys). No client role can read this table.
-- Values are inserted directly in the database, never committed to this repo.
create table if not exists public.server_settings (name text primary key, value text not null);
alter table public.server_settings enable row level security;
revoke all on public.server_settings from anon, authenticated;
