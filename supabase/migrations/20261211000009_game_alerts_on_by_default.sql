-- game alerts are on unless a player turns them off
alter table public.profiles alter column match_alerts set default true;
update public.profiles set match_alerts = true;
