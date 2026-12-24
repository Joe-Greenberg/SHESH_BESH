-- badges the owner awards by hand (shown on player cards and next to names)
create table if not exists public.custom_badges (
  user_id uuid not null references public.profiles(id) on delete cascade,
  badge_id text not null, icon text not null, name text not null, descr text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, badge_id)
);
alter table public.custom_badges enable row level security;
do $mig$
declare src text := pg_get_functiondef('public.player_cards'::regproc);
begin
  if position('custom_badges' in src) = 0 then
    src := replace(src, '    user_id := uid; skill :=',
      '    -- badges the owner awarded by hand
    b := b || coalesce((select jsonb_agg(jsonb_build_object(''id'', cb.badge_id, ''icon'', cb.icon, ''name'', cb.name, ''desc'', cb.descr) order by cb.created_at)
                        from public.custom_badges cb where cb.user_id = uid), ''[]''::jsonb);
    user_id := uid; skill :=');
    execute src;
  end if;
end $mig$;
