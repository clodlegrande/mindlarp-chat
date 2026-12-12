-- MindLarp Chat — hardening pass.
--
-- 1. Align the stored model catalog with mindlarp.com/models.
-- 2. Atomic daily-quota reservation (chat.reserve_usage).
-- 3. public.chat_activity must work for regular users, not only service_role.
-- 4. Drop the unused site -> chat SSO handoff table.
-- 5. Consolidate public.sso_identity_links on the mindlarp-site shape.
-- 6. Stop granting blanket privileges on future chat tables.

-- ---------------------------------------------------------------------------
-- 1. Model catalog: larp-1 / larp-1-coder
-- ---------------------------------------------------------------------------
update chat.settings set default_model = 'larp-1' where default_model = 'MindLarp-Larp-1';
update chat.settings set default_model = 'larp-1-coder' where default_model = 'MindLarp-Larp-1-Code';
update chat.projects set default_model = 'larp-1' where default_model = 'MindLarp-Larp-1';
update chat.projects set default_model = 'larp-1-coder' where default_model = 'MindLarp-Larp-1-Code';
update chat.conversations set model = 'larp-1' where model = 'MindLarp-Larp-1';
update chat.conversations set model = 'larp-1-coder' where model = 'MindLarp-Larp-1-Code';

-- ---------------------------------------------------------------------------
-- 2. Atomic quota reservation
-- ---------------------------------------------------------------------------
-- The usage row is written before the model stream starts, inside a per-user
-- advisory lock. Checking "used < limit" in application code and recording only
-- after the stream let parallel requests all pass the same stale count, and let
-- a timed-out or crashed request escape billing entirely.
create or replace function chat.reserve_usage(
  p_user_id uuid,
  p_daily_limit integer,
  p_external_used integer,
  p_conversation_id uuid,
  p_provider text,
  p_model text,
  p_mode text,
  p_agent_mode boolean,
  p_skills text[]
) returns jsonb
language plpgsql
security definer
set search_path = chat, public
as $$
declare
  v_chat_used integer;
  v_external integer := greatest(coalesce(p_external_used, 0), 0);
  v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select count(*) into v_chat_used
  from chat.usage_events
  where user_id = p_user_id
    and created_at >= (date_trunc('day', now() at time zone 'utc') at time zone 'utc');

  if v_chat_used + v_external >= p_daily_limit then
    return jsonb_build_object('id', null, 'used', v_chat_used + v_external);
  end if;

  insert into chat.usage_events (
    user_id, conversation_id, provider, model, mode, agent_mode, skills, status
  ) values (
    p_user_id, p_conversation_id, p_provider, p_model, p_mode, p_agent_mode,
    coalesce(p_skills, '{}'), 'pending'
  )
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'used', v_chat_used + v_external + 1);
end;
$$;

revoke all on function chat.reserve_usage(uuid, integer, integer, uuid, text, text, text, boolean, text[])
  from public, anon, authenticated;
grant execute on function chat.reserve_usage(uuid, integer, integer, uuid, text, text, text, boolean, text[])
  to service_role;

-- ---------------------------------------------------------------------------
-- 3. chat_activity for regular users
-- ---------------------------------------------------------------------------
-- A security_invoker view runs as the caller, and authenticated has no SELECT
-- on auth.users: the previous join made every query fail with permission
-- denied. Grouping by conversations.user_id keeps the same columns and lets the
-- underlying chat RLS decide what the caller may see.
drop view if exists public.chat_activity;
create view public.chat_activity
with (security_invoker = true) as
select
  c.user_id,
  count(distinct c.id) as conversations,
  count(distinct m.id) as messages,
  count(distinct a.id) as artifacts,
  max(c.last_message_at) as last_chat_at
from chat.conversations c
left join chat.messages m on m.conversation_id = c.id
left join chat.artifacts a on a.user_id = c.user_id
group by c.user_id;

grant select on public.chat_activity to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Unused SSO handoff
-- ---------------------------------------------------------------------------
-- The main site is a marketing property with no session of its own, so it never
-- minted handoff tokens. The chat route that consumed them is gone.
drop table if exists public.sso_handoffs;

-- ---------------------------------------------------------------------------
-- 5. sso_identity_links: one canonical shape
-- ---------------------------------------------------------------------------
-- mindlarp-site owns this table (uuid key, id primary key). The chat's original
-- migration created a text-keyed variant; whichever ran first won, leaving two
-- possible schemas. Reconcile to the site's shape, idempotently.
do $$
begin
  if to_regclass('public.sso_identity_links') is null then
    create table public.sso_identity_links (
      id uuid primary key default gen_random_uuid(),
      site_user_id uuid not null unique,
      auth_user_id uuid not null unique references auth.users(id) on delete cascade,
      email text not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  else
    if not exists (
      select 1 from information_schema.columns
      where table_schema = 'public'
        and table_name = 'sso_identity_links'
        and column_name = 'id'
    ) then
      alter table public.sso_identity_links
        add column id uuid not null default gen_random_uuid();
      alter table public.sso_identity_links drop constraint sso_identity_links_pkey;
      alter table public.sso_identity_links add primary key (id);
      alter table public.sso_identity_links
        add constraint sso_identity_links_site_user_id_key unique (site_user_id);
    end if;

    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public'
        and table_name = 'sso_identity_links'
        and column_name = 'site_user_id'
        and data_type = 'text'
    ) then
      if exists (
        select 1 from public.sso_identity_links
        where site_user_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ) then
        raise exception
          'sso_identity_links.site_user_id holds non-UUID values; reconcile them before converting to uuid';
      end if;
      alter table public.sso_identity_links
        alter column site_user_id type uuid using site_user_id::uuid;
    end if;
  end if;
end $$;

alter table public.sso_identity_links enable row level security;
revoke all on table public.sso_identity_links from anon, authenticated;
grant all on table public.sso_identity_links to service_role;

-- ---------------------------------------------------------------------------
-- 6. No blanket privileges on future chat tables
-- ---------------------------------------------------------------------------
-- With the previous default, any new chat table created without RLS would be
-- fully open to every authenticated user. New tables must grant explicitly.
alter default privileges in schema chat revoke all on tables from authenticated, anon;
alter default privileges in schema chat revoke all on sequences from authenticated, anon;
alter default privileges in schema chat grant all on tables to service_role;
alter default privileges in schema chat grant all on sequences to service_role;
