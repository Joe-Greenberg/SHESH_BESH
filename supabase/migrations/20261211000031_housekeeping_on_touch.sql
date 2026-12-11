-- touch() also tidies the caller's own leftovers: expired challenges and seats, and matches idle 6+ hours
-- (closed as 'abandoned', which doesn't count toward anything)
create or replace function public.touch() returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set last_seen = now() where id = auth.uid();
  update public.challenges set status = 'expired' where status = 'pending' and expires_at < now() and auth.uid() in (from_user, to_user);
  update public.open_seats set status = 'cancelled' where status = 'open' and expires_at < now() and user_id = auth.uid();
  update public.games set status = 'abandoned', version = version + 1, updated_at = now()
    where status = 'active' and updated_at < now() - interval '6 hours' and auth.uid() in (white, black);
end $$;
