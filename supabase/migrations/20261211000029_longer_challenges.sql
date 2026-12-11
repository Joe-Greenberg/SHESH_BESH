-- challenges stay open 15 minutes (they live in the Requests list now)
alter table public.challenges alter column expires_at set default now() + interval '15 minutes';
