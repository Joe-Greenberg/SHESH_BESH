-- Input safety: names can't contain HTML characters, and avatars can only be a built-in animal or an inline image.
alter table public.profiles add constraint display_name_plain check (display_name !~ '[<>&"''`]');
alter table public.profiles add constraint avatar_shape check (
  jsonb_typeof(avatar) = 'object'
  and (avatar - 'a' - 'photo') = '{}'::jsonb
  and (not (avatar ? 'a') or (avatar->>'a') ~ '^[a-z]{1,16}$')
  and (not (avatar ? 'photo') or (avatar->>'photo') ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$')
);

-- trigger helpers are not callable as API functions
revoke execute on function public.event_rate_limit(), public.chat_rate_limit(), public.protect_profile() from public, anon, authenticated;

-- indexes for foreign keys
create index if not exists app_events_user on public.app_events (user_id);
create index if not exists friendships_requested_by on public.friendships (requested_by);
create index if not exists game_messages_user on public.game_messages (user_id);
create index if not exists game_reviews_created_by on public.game_reviews (created_by);
create index if not exists invites_created_by on public.invites (created_by);
create index if not exists open_seats_taken_by on public.open_seats (taken_by);
create index if not exists profiles_invited_by on public.profiles (invited_by);
create index if not exists rating_history_game on public.rating_history (game_id);
