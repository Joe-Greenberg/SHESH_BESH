-- Owner controls: remove a member's access, stop a member from inviting, turn invite links off for everyone,
-- and disable single links.

alter table public.profiles
  add column if not exists banned boolean not null default false,
  add column if not exists can_invite boolean not null default true;
alter table public.invites add column if not exists disabled boolean not null default false;
insert into public.server_settings values ('invites_enabled', 'true') on conflict (name) do nothing;

create or replace function public.protect_profile() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated','anon') then
    new.rating := old.rating; new.rated_games := old.rated_games; new.wins := old.wins; new.losses := old.losses;
    new.invited_by := old.invited_by; new.created_at := old.created_at; new.id := old.id; new.last_seen := old.last_seen;
    new.is_admin := old.is_admin; new.banned := old.banned; new.can_invite := old.can_invite;
  end if;
  return new;
end $$;

-- a removed member is no longer a member anywhere
create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and not banned);
$$;

create or replace function public.invites_on() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value = 'true' from public.server_settings where name = 'invites_enabled'), true);
$$;
create or replace function public.invite_usable(i public.invites) returns boolean
language sql stable security definer set search_path = public as $$
  select public.invites_on() and not i.disabled and i.uses < i.max_uses and i.expires_at > now()
    and (i.created_by is null or exists (select 1 from public.profiles p where p.id = i.created_by and p.can_invite and not p.banned));
$$;

create or replace function public.check_invite(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i public.invites; inviter text;
begin
  select * into i from public.invites where code = lower(trim(p_code));
  if not found or not public.invite_usable(i) then return jsonb_build_object('ok', false); end if;
  select display_name into inviter from public.profiles where id = i.created_by;
  return jsonb_build_object('ok', true, 'inviter', inviter);
end $$;

create or replace function public.redeem_invite(p_code text, p_username text, p_display text, p_avatar jsonb) returns public.profiles
language plpgsql security definer set search_path = public, extensions as $$
declare i public.invites; me uuid := auth.uid(); prof public.profiles; uname text := lower(trim(p_username));
begin
  if me is null then raise exception 'Sign in first'; end if;
  if exists (select 1 from public.profiles where id = me) then raise exception 'You already have a profile'; end if;
  select * into i from public.invites where code = lower(trim(p_code)) for update;
  if not found or not public.invite_usable(i) then raise exception 'That invite code is not valid or has expired'; end if;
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
declare c text; adm boolean; ok boolean;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  select is_admin, can_invite into adm, ok from public.profiles where id = auth.uid();
  if not adm and not public.invites_on() then raise exception 'Invite links are turned off right now'; end if;
  if not ok then raise exception 'Invite links are turned off for your account'; end if;
  select code into c from public.invites where created_by = auth.uid() and not disabled and uses < max_uses
    and expires_at > now() + interval '3 days' order by created_at desc limit 1;
  if c is not null then return c; end if;
  insert into public.invites (created_by, max_uses, expires_at)
    values (auth.uid(), case when adm then 500 else 25 end, now() + case when adm then interval '1 year' else interval '30 days' end)
    returning code into c;
  return c;
end $$;

-- ----- admin-only -----
create or replace function public.assert_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and is_admin and not banned) then raise exception 'Admins only'; end if;
end $$;

create or replace function public.admin_people() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.assert_admin();
  return jsonb_build_object(
    'invites_enabled', public.invites_on(),
    'members', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'username', p.username, 'name', p.display_name, 'joined', p.created_at, 'last_seen', p.last_seen,
        'admin', p.is_admin, 'banned', p.banned, 'can_invite', p.can_invite,
        'invited_by', (select username from public.profiles i where i.id = p.invited_by),
        'invited', (select coalesce(jsonb_agg(c.username order by c.created_at), '[]') from public.profiles c where c.invited_by = p.id)
      ) order by p.created_at), '[]') from public.profiles p),
    'links', (select coalesce(jsonb_agg(jsonb_build_object(
        'code', v.code, 'by', (select username from public.profiles where id = v.created_by), 'uses', v.uses, 'max', v.max_uses,
        'expires', v.expires_at, 'disabled', v.disabled, 'usable', public.invite_usable(v)
      ) order by v.created_at desc), '[]') from public.invites v));
end $$;

create or replace function public.admin_set_invites(p_enabled boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  insert into public.server_settings values ('invites_enabled', case when p_enabled then 'true' else 'false' end)
    on conflict (name) do update set value = excluded.value;
end $$;

create or replace function public.admin_disable_invite(p_code text, p_disabled boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  update public.invites set disabled = p_disabled where code = p_code;
end $$;

-- remove (or restore) a member's access; also blocks their sign-in
create or replace function public.admin_set_member(p_user uuid, p_banned boolean, p_can_invite boolean) returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  perform public.assert_admin();
  if p_user = auth.uid() then raise exception 'You can''t change your own access'; end if;
  if exists (select 1 from public.profiles where id = p_user and is_admin) and p_banned then raise exception 'Can''t remove an admin'; end if;
  update public.profiles set banned = coalesce(p_banned, banned), can_invite = coalesce(p_can_invite, can_invite) where id = p_user;
  if p_banned is not null then
    update auth.users set banned_until = case when p_banned then 'infinity'::timestamptz else null end where id = p_user;
    if p_banned then
      update public.open_seats set status = 'cancelled' where user_id = p_user and status = 'open';
      update public.challenges set status = 'cancelled' where (from_user = p_user or to_user = p_user) and status = 'pending';
      update public.invites set disabled = true where created_by = p_user;
      delete from public.push_subscriptions where user_id = p_user;
    end if;
  end if;
end $$;

revoke execute on function public.invites_on(), public.invite_usable(public.invites), public.assert_admin() from public, anon, authenticated;
revoke execute on function public.admin_people(), public.admin_set_invites(boolean), public.admin_disable_invite(text, boolean),
  public.admin_set_member(uuid, boolean, boolean) from public, anon;
grant execute on function public.admin_people(), public.admin_set_invites(boolean), public.admin_disable_invite(text, boolean),
  public.admin_set_member(uuid, boolean, boolean) to authenticated;
grant execute on function public.check_invite(text) to authenticated;
