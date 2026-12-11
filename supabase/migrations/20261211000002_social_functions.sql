create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid());
$$;
revoke execute on function public.is_member() from public, anon;
grant execute on function public.is_member() to authenticated;

create policy "profiles readable by members" on public.profiles for select to authenticated using (public.is_member());
create policy "members see ratings" on public.rating_history for select to authenticated using (public.is_member());

create or replace function public.check_invite(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i public.invites; inviter text;
begin
  select * into i from public.invites where code = lower(trim(p_code));
  if not found or i.uses >= i.max_uses or i.expires_at < now() then return jsonb_build_object('ok', false); end if;
  select display_name into inviter from public.profiles where id = i.created_by;
  return jsonb_build_object('ok', true, 'inviter', inviter);
end $$;

create or replace function public.redeem_invite(p_code text, p_username text, p_display text, p_avatar jsonb)
returns public.profiles language plpgsql security definer set search_path = public, extensions as $$
declare i public.invites; me uuid := auth.uid(); prof public.profiles; uname text := lower(trim(p_username));
begin
  if me is null then raise exception 'Sign in first'; end if;
  if exists (select 1 from public.profiles where id = me) then raise exception 'You already have a profile'; end if;
  select * into i from public.invites where code = lower(trim(p_code)) for update;
  if not found or i.uses >= i.max_uses or i.expires_at < now() then raise exception 'That invite code is not valid or has expired'; end if;
  if uname !~ '^[a-z0-9_]{3,20}$' then raise exception 'Usernames are 3–20 lowercase letters, numbers or underscores'; end if;
  if exists (select 1 from public.profiles where username = uname) then raise exception 'That username is taken'; end if;
  insert into public.profiles (id, username, display_name, avatar, invited_by)
    values (me, uname, left(coalesce(nullif(trim(p_display), ''), uname), 24), coalesce(p_avatar, '{"a":"fox"}'), i.created_by)
    returning * into prof;
  update public.invites set uses = uses + 1 where code = i.code;
  if i.created_by is not null then
    insert into public.friendships (a, b, status, requested_by)
      values (least(me, i.created_by), greatest(me, i.created_by), 'accepted', i.created_by)
      on conflict do nothing;
  end if;
  return prof;
end $$;

create or replace function public.create_invite() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare c text;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  select code into c from public.invites where created_by = auth.uid() and uses < max_uses and expires_at > now() + interval '3 days' order by created_at desc limit 1;
  if c is not null then return c; end if;
  insert into public.invites (created_by) values (auth.uid()) returning code into c;
  return c;
end $$;

create or replace function public.friend_request(p_username text) returns text
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); other uuid; f public.friendships; pa uuid; pb uuid;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  select id into other from public.profiles where username = lower(trim(p_username));
  if other is null then raise exception 'No player with that username'; end if;
  if other = me then raise exception 'That''s you'; end if;
  select least(me, other), greatest(me, other) into pa, pb;
  select * into f from public.friendships where a = pa and b = pb;
  if found then
    if f.status = 'accepted' then return 'already friends'; end if;
    if f.status = 'blocked' then raise exception 'Can''t add this player'; end if;
    if f.requested_by <> me then update public.friendships set status = 'accepted' where a = pa and b = pb; return 'accepted'; end if;
    return 'pending';
  end if;
  insert into public.friendships (a, b, status, requested_by) values (pa, pb, 'pending', me);
  return 'sent';
end $$;

create or replace function public.friend_respond(p_user uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if p_accept then
    update public.friendships set status = 'accepted'
      where a = least(me, p_user) and b = greatest(me, p_user) and status = 'pending' and requested_by = p_user;
  else
    delete from public.friendships
      where a = least(me, p_user) and b = greatest(me, p_user) and status = 'pending' and requested_by = p_user;
  end if;
end $$;

create or replace function public.friend_remove(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  delete from public.friendships where a = least(me, p_user) and b = greatest(me, p_user)
    and (status <> 'blocked' or requested_by = me);
end $$;

create or replace function public.friend_block(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if not public.is_member() or p_user = me then raise exception 'Not allowed'; end if;
  insert into public.friendships (a, b, status, requested_by) values (least(me, p_user), greatest(me, p_user), 'blocked', me)
    on conflict (a, b) do update set status = 'blocked', requested_by = me;
  update public.challenges set status = 'cancelled' where status = 'pending'
    and ((from_user = me and to_user = p_user) or (from_user = p_user and to_user = me));
end $$;

-- the server commits to its secret dice seed when the challenge is sent; its hash is visible to both players
create or replace function public.send_challenge(p_to uuid, p_match_to int, p_rated boolean, p_seed text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare me uuid := auth.uid(); cid uuid; secret text := encode(gen_random_bytes(32), 'hex');
begin
  if not exists (select 1 from public.friendships where a = least(me, p_to) and b = greatest(me, p_to) and status = 'accepted') then
    raise exception 'You can only challenge friends';
  end if;
  if p_match_to not in (0, 1, 3, 5, 7, 9, 11, 13, 15, 17, 21, 25) then raise exception 'Invalid match length'; end if;
  if p_seed is null or length(p_seed) < 8 or length(p_seed) > 128 then raise exception 'Invalid seed'; end if;
  update public.challenges set status = 'cancelled' where from_user = me and status = 'pending';
  insert into public.challenges (from_user, to_user, match_to, rated, seed_hash, from_seed)
    values (me, p_to, p_match_to, coalesce(p_rated, true), encode(digest(secret, 'sha256'), 'hex'), p_seed)
    returning id into cid;
  insert into public.challenge_secrets values (cid, secret);
  return cid;
end $$;

create or replace function public.respond_challenge(p_id uuid, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if p_action = 'decline' then
    update public.challenges set status = 'declined' where id = p_id and to_user = me and status = 'pending';
  elsif p_action = 'cancel' then
    update public.challenges set status = 'cancelled' where id = p_id and from_user = me and status = 'pending';
  else raise exception 'Unknown action'; end if;
end $$;

revoke execute on function public.redeem_invite, public.create_invite, public.friend_request, public.friend_respond,
  public.friend_remove, public.friend_block, public.send_challenge, public.respond_challenge, public.check_invite from public, anon;
grant execute on function public.redeem_invite, public.create_invite, public.friend_request, public.friend_respond,
  public.friend_remove, public.friend_block, public.send_challenge, public.respond_challenge, public.check_invite to authenticated;

-- The first member joins with a one-time founder invite created directly in the database
-- (kept out of this public repo), e.g.:
--   insert into public.invites (created_by, max_uses) values (null, 1) returning code;
