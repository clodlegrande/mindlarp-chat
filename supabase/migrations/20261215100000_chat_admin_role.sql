-- Chat-native service accounts (2026-12-15).
--
-- Admins manage users and subscriptions from /admin inside the chat itself.
-- The role lives on chat.settings; the column is read-only for clients, so
-- nobody can promote themselves — promotion happens through the service-role
-- key (scripts/make-admin.mjs).

alter table chat.settings
  add column if not exists role text not null default 'user'
  check (role in ('user', 'admin'));

-- A column-level REVOKE is ineffective while authenticated holds table-level
-- UPDATE, so guard the column with a trigger instead: only the service-role
-- key (scripts/make-admin.mjs) or a direct DB superuser session (seed.sql,
-- dashboard SQL — never reachable through PostgREST) may set or change the
-- role.
create or replace function chat.guard_settings_role()
returns trigger
language plpgsql
security invoker
set search_path = chat, public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and current_user not in ('postgres', 'supabase_admin') then
    if tg_op = 'INSERT' and new.role <> 'user' then
      raise exception 'Only service accounts can assign the admin role';
    end if;
    if tg_op = 'UPDATE' and new.role is distinct from old.role then
      raise exception 'Only service accounts can change the admin role';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists settings_guard_role on chat.settings;
create trigger settings_guard_role
  before insert or update on chat.settings
  for each row execute function chat.guard_settings_role();

-- Chat admins plus console team admins (public.profiles, when present).
create or replace function chat.is_admin()
returns boolean
language plpgsql
security definer
set search_path = chat, public
stable
as $$
begin
  if exists (
    select 1 from chat.settings
    where user_id = auth.uid() and role = 'admin'
  ) then
    return true;
  end if;
  return chat.is_team_admin();
end;
$$;

grant execute on function chat.is_admin() to authenticated, service_role;

-- Team admins could already read all usage; chat admins now can too.
drop policy if exists usage_events_select on chat.usage_events;
create policy usage_events_select on chat.usage_events
  for select to authenticated
  using (user_id = auth.uid() or chat.is_admin());
