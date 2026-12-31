-- Security hardening pass (2026-12-31).
--
-- 1. Tighten chat schema/table/sequence privileges for browser roles.
-- 2. Enforce cross-table ownership in RLS (messages, conversations, files,
--    artifacts) and make usage_events read-only to clients.
-- 3. Validate stored model ids and cap user-controlled text columns.
-- 4. Enforce per-user project-file quotas in the database.
-- 5. Count agent mode against the Free weekly coding cap.
-- 6. Add the append-only admin audit log and bounded admin usage aggregate.

-- ---------------------------------------------------------------------------
-- 1. Privileges
-- ---------------------------------------------------------------------------
revoke create on schema chat from public, anon, authenticated;

revoke all on all tables in schema chat from anon;
revoke references, trigger, truncate on all tables in schema chat from anon, authenticated;
revoke all on all sequences in schema chat from anon, authenticated;
grant all on all sequences in schema chat to service_role;

alter default privileges in schema chat
  revoke references, trigger, truncate on tables from anon, authenticated;
alter default privileges in schema chat
  revoke all on sequences from anon, authenticated;
alter default privileges in schema chat
  grant all on sequences to service_role;

-- Usage/billing rows are written only by the service-role RPC/admin client.
revoke insert, update, delete, references, trigger, truncate
  on table chat.usage_events from anon, authenticated;
grant select on table chat.usage_events to authenticated;
drop policy if exists usage_events_insert on chat.usage_events;

-- ---------------------------------------------------------------------------
-- 2. RLS: a child row must belong to the caller's own parent as well
-- ---------------------------------------------------------------------------
drop policy if exists conversations_owner on chat.conversations;
create policy conversations_owner on chat.conversations
  for all to authenticated
  using (
    user_id = auth.uid()
    and (
      project_id is null
      or exists (
        select 1 from chat.projects p
        where p.id = conversations.project_id and p.user_id = auth.uid()
      )
    )
  )
  with check (
    user_id = auth.uid()
    and (
      project_id is null
      or exists (
        select 1 from chat.projects p
        where p.id = conversations.project_id and p.user_id = auth.uid()
      )
    )
  );

drop policy if exists messages_owner on chat.messages;
create policy messages_owner on chat.messages
  for all to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from chat.conversations c
      where c.id = messages.conversation_id and c.user_id = auth.uid()
    )
  )
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from chat.conversations c
      where c.id = messages.conversation_id and c.user_id = auth.uid()
    )
  );

drop policy if exists project_files_owner on chat.project_files;
create policy project_files_owner on chat.project_files
  for all to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from chat.projects p
      where p.id = project_files.project_id and p.user_id = auth.uid()
    )
  )
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from chat.projects p
      where p.id = project_files.project_id and p.user_id = auth.uid()
    )
  );

drop policy if exists artifacts_owner on chat.artifacts;
create policy artifacts_owner on chat.artifacts
  for all to authenticated
  using (
    user_id = auth.uid()
    and (
      conversation_id is null
      or exists (
        select 1 from chat.conversations c
        where c.id = artifacts.conversation_id and c.user_id = auth.uid()
      )
    )
    and (
      message_id is null
      or exists (
        select 1 from chat.messages m
        where m.id = artifacts.message_id and m.user_id = auth.uid()
      )
    )
  )
  with check (
    user_id = auth.uid()
    and (
      conversation_id is null
      or exists (
        select 1 from chat.conversations c
        where c.id = artifacts.conversation_id and c.user_id = auth.uid()
      )
    )
    and (
      message_id is null
      or exists (
        select 1 from chat.messages m
        where m.id = artifacts.message_id and m.user_id = auth.uid()
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Model allow-list + text quotas (normalize legacy/oversized rows first)
-- ---------------------------------------------------------------------------
update chat.settings set default_model = 'larp-1' where default_model = 'MindLarp-Larp-1';
update chat.settings set default_model = 'larp-1-coder' where default_model = 'MindLarp-Larp-1-Code';
update chat.projects set default_model = 'larp-1' where default_model = 'MindLarp-Larp-1';
update chat.projects set default_model = 'larp-1-coder' where default_model = 'MindLarp-Larp-1-Code';
update chat.conversations set model = 'larp-1' where model = 'MindLarp-Larp-1';
update chat.conversations set model = 'larp-1-coder' where model = 'MindLarp-Larp-1-Code';

update chat.settings
set default_model = ''
where default_model not in ('', 'larp-1', 'larp-1-coder', 'mock-1');
update chat.projects
set default_model = ''
where default_model not in ('', 'larp-1', 'larp-1-coder', 'mock-1');
update chat.conversations
set model = ''
where model not in ('', 'larp-1', 'larp-1-coder', 'mock-1');

alter table chat.settings drop constraint if exists settings_model_allowed;
alter table chat.settings add constraint settings_model_allowed
  check (default_model in ('', 'larp-1', 'larp-1-coder', 'mock-1'));
alter table chat.projects drop constraint if exists projects_model_allowed;
alter table chat.projects add constraint projects_model_allowed
  check (default_model in ('', 'larp-1', 'larp-1-coder', 'mock-1'));
alter table chat.conversations drop constraint if exists conversations_model_allowed;
alter table chat.conversations add constraint conversations_model_allowed
  check (model in ('', 'larp-1', 'larp-1-coder', 'mock-1'));

update chat.settings
set display_name = left(display_name, 80),
    system_prompt = left(system_prompt, 16000),
    enabled_skills = case when cardinality(enabled_skills) > 20 then enabled_skills[1:20] else enabled_skills end;
update chat.projects
set description = left(description, 2000),
    instructions = left(instructions, 16000),
    enabled_skills = case when cardinality(enabled_skills) > 20 then enabled_skills[1:20] else enabled_skills end;
update chat.conversations
set title = left(title, 120),
    enabled_skills = case when cardinality(enabled_skills) > 20 then enabled_skills[1:20] else enabled_skills end;
update chat.skills
set description = left(description, 2000),
    instructions = left(instructions, 16000);
update chat.project_files
set name = left(name, 200),
    extracted_text = left(extracted_text, 50000),
    size_bytes = greatest(size_bytes, 0);

alter table chat.settings drop constraint if exists settings_text_limits;
alter table chat.settings add constraint settings_text_limits
  check (
    char_length(display_name) <= 80
    and char_length(system_prompt) <= 16000
    and cardinality(enabled_skills) <= 20
  );
alter table chat.projects drop constraint if exists projects_text_limits;
alter table chat.projects add constraint projects_text_limits
  check (
    char_length(description) <= 2000
    and char_length(instructions) <= 16000
    and cardinality(enabled_skills) <= 20
  );
alter table chat.conversations drop constraint if exists conversations_text_limits;
alter table chat.conversations add constraint conversations_text_limits
  check (
    char_length(title) <= 120
    and cardinality(enabled_skills) <= 20
  );
alter table chat.skills drop constraint if exists skills_text_limits;
alter table chat.skills add constraint skills_text_limits
  check (
    char_length(description) <= 2000
    and char_length(instructions) <= 16000
  );
alter table chat.project_files drop constraint if exists project_files_text_limits;
alter table chat.project_files add constraint project_files_text_limits
  check (
    char_length(name) <= 200
    and char_length(extracted_text) <= 50000
    and size_bytes >= 0
  );

-- ---------------------------------------------------------------------------
-- 4. Project file quota (defense in depth against direct PostgREST inserts)
-- ---------------------------------------------------------------------------
create or replace function chat.enforce_project_file_quota()
returns trigger
language plpgsql
security definer
set search_path = chat, public
as $$
declare
  v_count integer;
  v_bytes bigint;
begin
  if new.size_bytes < 0 then
    raise exception 'Invalid file size' using errcode = '23514';
  end if;
  if not exists (
    select 1 from chat.projects p
    where p.id = new.project_id and p.user_id = new.user_id
  ) then
    raise exception 'Project does not belong to the user' using errcode = '23514';
  end if;

  -- Serialize quota checks per user so concurrent direct inserts cannot race.
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 1));

  if tg_op = 'UPDATE' then
    select count(*), coalesce(sum(size_bytes), 0)
      into v_count, v_bytes
    from chat.project_files
    where user_id = new.user_id and id <> new.id;
  else
    select count(*), coalesce(sum(size_bytes), 0)
      into v_count, v_bytes
    from chat.project_files
    where user_id = new.user_id;
  end if;

  if v_count >= 50 then
    raise exception 'Project file count limit exceeded' using errcode = '23514';
  end if;
  if v_bytes + new.size_bytes > 100 * 1024 * 1024 then
    raise exception 'Project storage quota exceeded' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists project_files_quota on chat.project_files;
create trigger project_files_quota
  before insert or update of size_bytes, project_id, user_id on chat.project_files
  for each row execute function chat.enforce_project_file_quota();

-- ---------------------------------------------------------------------------
-- 5. Weekly coding cap includes agent mode (matches the app's reservation)
-- ---------------------------------------------------------------------------
create or replace function chat.reserve_usage(
  p_user_id uuid,
  p_daily_limit integer,
  p_external_used integer,
  p_conversation_id uuid,
  p_provider text,
  p_model text,
  p_mode text,
  p_agent_mode boolean,
  p_skills text[],
  p_coding_weekly_limit integer default null
) returns jsonb
language plpgsql
security definer
set search_path = chat, public
as $$
declare
  v_chat_used integer;
  v_coding_used integer;
  v_external integer := greatest(coalesce(p_external_used, 0), 0);
  v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  if p_daily_limit is not null then
    select count(*) into v_chat_used
    from chat.usage_events
    where user_id = p_user_id
      and created_at >= (date_trunc('day', now() at time zone 'utc') at time zone 'utc');

    if v_chat_used + v_external >= p_daily_limit then
      return jsonb_build_object(
        'id', null, 'used', v_chat_used + v_external, 'limit', p_daily_limit, 'window', 'day'
      );
    end if;
  end if;

  if p_coding_weekly_limit is not null then
    select count(*) into v_coding_used
    from chat.usage_events
    where user_id = p_user_id
      and (mode in ('coding', 'agent') or model = 'larp-1-coder')
      and created_at >= now() - interval '7 days';

    if v_coding_used >= p_coding_weekly_limit then
      return jsonb_build_object(
        'id', null, 'used', v_coding_used, 'limit', p_coding_weekly_limit, 'window', 'week'
      );
    end if;
  end if;

  insert into chat.usage_events (
    user_id, conversation_id, provider, model, mode, agent_mode, skills, status
  ) values (
    p_user_id, p_conversation_id, p_provider, p_model, p_mode, p_agent_mode,
    coalesce(p_skills, '{}'), 'pending'
  )
  returning id into v_id;

  select count(*) into v_chat_used
  from chat.usage_events
  where user_id = p_user_id
    and created_at >= (date_trunc('day', now() at time zone 'utc') at time zone 'utc');

  return jsonb_build_object(
    'id', v_id, 'used', v_chat_used + v_external, 'limit', p_daily_limit, 'window', 'day'
  );
end;
$$;

revoke all on function chat.reserve_usage(uuid, integer, integer, uuid, text, text, text, boolean, text[], integer)
  from public, anon, authenticated;
grant execute on function chat.reserve_usage(uuid, integer, integer, uuid, text, text, text, boolean, text[], integer)
  to service_role;

-- ---------------------------------------------------------------------------
-- 6. Admin audit log + bounded admin usage aggregate
-- ---------------------------------------------------------------------------
create table if not exists chat.admin_audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users (id) on delete set null,
  actor_email text not null default '',
  action text not null,
  target_user_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_log_created_idx
  on chat.admin_audit_log (created_at desc);

alter table chat.admin_audit_log enable row level security;
revoke all on table chat.admin_audit_log from public, anon, authenticated;
grant all on table chat.admin_audit_log to service_role;

create or replace function chat.admin_usage_today(p_limit integer default 2000)
returns table (user_id uuid, requests bigint)
language sql
security definer
set search_path = chat, public
stable
as $$
  select user_id, count(*)::bigint as requests
  from chat.usage_events
  where created_at >= (date_trunc('day', now() at time zone 'utc') at time zone 'utc')
  group by user_id
  order by count(*) desc
  limit greatest(1, least(coalesce(p_limit, 2000), 5000))
$$;

revoke all on function chat.admin_usage_today(integer) from public, anon, authenticated;
grant execute on function chat.admin_usage_today(integer) to service_role;

revoke all on all sequences in schema chat from anon, authenticated;
grant all on all sequences in schema chat to service_role;
