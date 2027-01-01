-- ---------------------------------------------------------------------------
-- Weekly rolling request quotas across all plans (Free, Pro, Plus, Studio).
-- Keeps the exact RPC argument signature of chat.reserve_usage for PostgREST
-- compatibility while measuring plan request ceilings over a rolling 7-day
-- window (`now() - interval '7 days'`) and tagging whether the total weekly
-- limit or the Free coding/agent sub-cap blocked the reservation.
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
