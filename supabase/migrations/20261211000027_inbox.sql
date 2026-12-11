-- In-app inbox: new items, badges, challenges, friend requests, rating changes, and messages from the owner.
create table if not exists public.notifications (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('item', 'badge', 'challenge', 'declined', 'friend', 'rating', 'owner')),
  title text not null check (char_length(title) <= 120),
  body text check (char_length(body) <= 600),
  data jsonb,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notifications_user on public.notifications (user_id, id desc);
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
create policy "read own notifications" on public.notifications for select to authenticated using (user_id = (select auth.uid()));
alter publication supabase_realtime add table public.notifications;

-- what each member has already been told about (so unlocks and badges are announced once)
alter table public.profiles add column if not exists notified jsonb not null default '{}'::jsonb;

create or replace function public.mark_notifications_read() returns void
language sql security definer set search_path = public as $$
  update public.notifications set read_at = now() where user_id = auth.uid() and read_at is null;
$$;

-- gifts
create or replace function public.notify_grant() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, kind, title, body, data)
  values (new.user_id, 'item', 'You got a gift', coalesce(new.note, 'A new look was added to your shop.'), jsonb_build_object('item', new.item, 'gift', true));
  return new;
end $$;
drop trigger if exists notify_grant on public.item_grants;
create trigger notify_grant after insert on public.item_grants for each row execute function public.notify_grant();

-- challenges and declines
create or replace function public.notify_challenge() returns trigger language plpgsql security definer set search_path = public as $$
declare n text;
begin
  if tg_op = 'INSERT' then
    select display_name into n from public.profiles where id = new.from_user;
    insert into public.notifications (user_id, kind, title, body, data)
    values (new.to_user, 'challenge', n || ' challenged you', case when new.match_to > 0 then new.match_to || '-point match' else 'One game' end, jsonb_build_object('from', new.from_user));
  elsif new.status = 'declined' and old.status = 'pending' then
    select display_name into n from public.profiles where id = new.to_user;
    insert into public.notifications (user_id, kind, title, data) values (new.from_user, 'declined', n || ' declined your challenge', jsonb_build_object('from', new.to_user));
  end if;
  return new;
end $$;
drop trigger if exists notify_challenge on public.challenges;
create trigger notify_challenge after insert or update on public.challenges for each row execute function public.notify_challenge();

-- friend requests and accepts
create or replace function public.notify_friend() returns trigger language plpgsql security definer set search_path = public as $$
declare other uuid; n text;
begin
  other := case when new.requested_by = new.a then new.b else new.a end;
  if tg_op = 'INSERT' and new.status = 'pending' then
    select display_name into n from public.profiles where id = new.requested_by;
    insert into public.notifications (user_id, kind, title, data) values (other, 'friend', n || ' wants to be friends', jsonb_build_object('from', new.requested_by));
  elsif tg_op = 'UPDATE' and new.status = 'accepted' and old.status = 'pending' then
    select display_name into n from public.profiles where id = other;
    insert into public.notifications (user_id, kind, title, data) values (new.requested_by, 'friend', n || ' accepted your friend request', jsonb_build_object('from', other));
  end if;
  return new;
end $$;
drop trigger if exists notify_friend on public.friendships;
create trigger notify_friend after insert or update on public.friendships for each row execute function public.notify_friend();

-- rating changes, with ranking position
create or replace function public.notify_rating() returns trigger language plpgsql security definer set search_path = public as $$
declare d numeric := new.after - new.before; rk int; tot int;
begin
  select count(*) + 1 into rk from public.profiles where rated_games > 0 and not banned and rating > new.after and id <> new.user_id;
  select count(*) into tot from public.profiles where rated_games > 0 and not banned;
  insert into public.notifications (user_id, kind, title, body, data)
  values (new.user_id, 'rating', 'Rating ' || round(new.before) || ' → ' || round(new.after) || ' (' || case when d >= 0 then '+' else '' end || round(d, 1) || ')',
          'You''re #' || rk || ' of ' || greatest(tot, rk) || ' in the rankings.', jsonb_build_object('game', new.game_id, 'rank', rk));
  return new;
end $$;
drop trigger if exists notify_rating on public.rating_history;
create trigger notify_rating after insert on public.rating_history for each row execute function public.notify_rating();

-- new online unlocks and new badges: checked when the app opens or after a match
create or replace function public.sync_my_notices() returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); seen jsonb; unl text[]; old_unl text[]; k text; card record; old_b text[]; bd jsonb;
  names jsonb := '{"wins5":"Marble board","strong3":"Gold leaf board","games10":"Neon arcade board","loss5":"Grandpa''s kitchen table board",
    "cube8":"High roller board","gammon":"Solid gold checkers","bg":"Diamond checkers","takewin":"Poker chip checkers",
    "acc80":"Bottle cap checkers","blunder3":"Rubber duck checkers","sixes3":"Gold dice","badluck":"Fuzzy dice","redouble":"Gold cube"}';
begin
  if not public.is_member() then return; end if;
  select notified into seen from public.profiles where id = me;
  unl := public.server_unlocks(me);
  if seen ? 'unlocks' then
    old_unl := array(select jsonb_array_elements_text(seen->'unlocks'));
    foreach k in array unl loop
      if not k = any(old_unl) and names ? k then
        insert into public.notifications (user_id, kind, title, body, data)
        values (me, 'item', 'Unlocked: ' || (names->>k), 'Earned online, so opponents see it too when it''s the rarer look.', jsonb_build_object('unlock', k));
      end if;
    end loop;
  end if;
  select * into card from public.player_cards(array[me]) limit 1;
  if found then
    if seen ? 'badges' then
      old_b := array(select jsonb_array_elements_text(seen->'badges'));
      for bd in select * from jsonb_array_elements(card.badges) loop
        if not (bd->>'id') = any(old_b) then
          insert into public.notifications (user_id, kind, title, body, data)
          values (me, 'badge', 'New badge: ' || (bd->>'icon') || ' ' || (bd->>'name'), replace(bd->>'desc', 'them', 'you'), jsonb_build_object('badge', bd->>'id'));
        end if;
      end loop;
    end if;
    seen := seen || jsonb_build_object('badges', (select coalesce(jsonb_agg(b->>'id'), '[]') from jsonb_array_elements(card.badges) b));
  end if;
  seen := seen || jsonb_build_object('unlocks', to_jsonb(unl));
  update public.profiles set notified = seen where id = me;
end $$;

-- owner messages (sent from the database): one member, or everyone when p_to is null
create or replace function public.owner_message(p_to uuid, p_title text, p_body text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.notifications (user_id, kind, title, body)
  select id, 'owner', p_title, p_body from public.profiles where (p_to is null or id = p_to) and not banned;
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.notify_grant(), public.notify_challenge(), public.notify_friend(), public.notify_rating(),
  public.owner_message(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.mark_notifications_read(), public.sync_my_notices() from public, anon;
grant execute on function public.mark_notifications_read(), public.sync_my_notices() to authenticated;
