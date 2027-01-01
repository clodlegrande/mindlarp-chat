-- ---------------------------------------------------------------------------
-- Audit fixes:
-- 1. Exclude provider/gateway stream errors (`status = 'error'`) from rolling
--    weekly quota counts in `chat.reserve_usage`, while keeping `pending`
--    (in-flight / abruptly closed), `stopped` (client-aborted) and `complete`
--    requests billed.
-- 2. Move `syncNoteLinks` into a single transactional, advisory-locked
--    Postgres RPC `chat.sync_note_links(uuid, text[])` so autosaves never race
--    with 23505, never pull 500 notes over HTTP and never truncate dangling or
--    incoming link scans at 5,000 rows.
-- ---------------------------------------------------------------------------

-- 1. Quota reservation: ignore failed upstream provider runs (`status = 'error'`).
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
      and status <> 'error'
      and created_at >= now() - interval '7 days';

    if v_chat_used + v_external >= p_daily_limit then
      return jsonb_build_object(
        'id', null,
        'used', v_chat_used + v_external,
        'limit', p_daily_limit,
        'window', 'week',
        'cap', 'total'
      );
    end if;
  end if;

  if p_coding_weekly_limit is not null then
    select count(*) into v_coding_used
    from chat.usage_events
    where user_id = p_user_id
      and status <> 'error'
      and (mode in ('coding', 'agent') or model = 'larp-1-coder')
      and created_at >= now() - interval '7 days';

    if v_coding_used >= p_coding_weekly_limit then
      return jsonb_build_object(
        'id', null,
        'used', v_coding_used,
        'limit', p_coding_weekly_limit,
        'window', 'week',
        'cap', 'coding'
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
    and status <> 'error'
    and created_at >= now() - interval '7 days';

  return jsonb_build_object(
    'id', v_id,
    'used', v_chat_used + v_external,
    'limit', p_daily_limit,
    'window', 'week',
    'cap', 'total'
  );
end;
$$;

revoke all on function chat.reserve_usage(uuid, integer, integer, uuid, text, text, text, boolean, text[], integer)
  from public, anon, authenticated;
grant execute on function chat.reserve_usage(uuid, integer, integer, uuid, text, text, text, boolean, text[], integer)
  to service_role;

-- 2. Atomic note-link synchronization in Postgres.
create index if not exists note_links_user_title_key_idx
  on chat.note_links (user_id, lower(btrim(regexp_replace(target_title, '\s+', ' ', 'g'))));

create or replace function chat.sync_note_links(
  p_note_id uuid,
  p_links text[]
) returns void
language plpgsql
security invoker
set search_path = pg_catalog, chat
as $$
declare
  v_user_id uuid := auth.uid();
  v_title text;
  v_title_key text;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  -- Serialize concurrent autosaves per user so delete+insert and backlink
  -- resolution never interleave or raise 23505.
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text, 4));

  select title into v_title
  from chat.notes
  where id = p_note_id
    and user_id = v_user_id;

  if not found then
    raise exception 'Note not found' using errcode = 'P0002';
  end if;

  v_title_key := lower(btrim(regexp_replace(v_title, '\s+', ' ', 'g')));

  delete from chat.note_links
  where user_id = v_user_id
    and source_note_id = p_note_id;

  if p_links is not null and coalesce(array_length(p_links, 1), 0) > 0 then
    insert into chat.note_links (user_id, source_note_id, target_title, target_note_id)
    select
      v_user_id,
      p_note_id,
      dedup.clean_title,
      target.id
    from (
      select distinct on (lower(clean_title))
        clean_title,
        ord
      from (
        select
          left(btrim(regexp_replace(raw_link, '\s+', ' ', 'g')), 200) as clean_title,
          ord
        from unnest(p_links) with ordinality as u(raw_link, ord)
      ) cleaned
      where clean_title <> ''
      order by lower(clean_title), ord
    ) dedup
    left join lateral (
      select n.id
      from chat.notes n
      where n.user_id = v_user_id
        and lower(btrim(regexp_replace(n.title, '\s+', ' ', 'g'))) = lower(dedup.clean_title)
      order by n.created_at asc, n.id asc
      limit 1
    ) target on true
    order by dedup.ord
    limit 500
    on conflict (source_note_id, lower(target_title))
    do update set
      target_title = excluded.target_title,
      target_note_id = excluded.target_note_id;
  end if;

  -- Detach incoming links that pointed at this note before a title rename.
  update chat.note_links
  set target_note_id = null
  where user_id = v_user_id
    and target_note_id = p_note_id
    and lower(btrim(regexp_replace(target_title, '\s+', ' ', 'g'))) <> v_title_key;

  -- Resolve previously dangling links across the entire vault without a row cap.
  update chat.note_links
  set target_note_id = p_note_id
  where user_id = v_user_id
    and target_note_id is null
    and lower(btrim(regexp_replace(target_title, '\s+', ' ', 'g'))) = v_title_key;
end;
$$;

revoke all on function chat.sync_note_links(uuid, text[]) from public, anon;
grant execute on function chat.sync_note_links(uuid, text[]) to authenticated, service_role;
