-- Web push subscriptions (one row per device). Only the server reads them to send notifications.
create table if not exists public.push_subscriptions (
  endpoint text primary key check (char_length(endpoint) < 1000),
  user_id uuid not null references public.profiles(id) on delete cascade,
  p256dh text not null check (char_length(p256dh) < 200),
  auth text not null check (char_length(auth) < 100),
  created_at timestamptz not null default now(),
  last_ok timestamptz
);
create index if not exists push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

-- save this device for the signed-in member (moves the device over if someone else used it before)
create or replace function public.save_push(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  if p_endpoint !~ '^https://' then raise exception 'Invalid endpoint'; end if;
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values (p_endpoint, auth.uid(), p_p256dh, p_auth)
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
end $$;
create or replace function public.remove_push(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;
create or replace function public.has_push() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.push_subscriptions where user_id = auth.uid());
$$;
revoke execute on function public.save_push(text, text, text), public.remove_push(text), public.has_push() from public, anon;
grant execute on function public.save_push(text, text, text), public.remove_push(text), public.has_push() to authenticated;
