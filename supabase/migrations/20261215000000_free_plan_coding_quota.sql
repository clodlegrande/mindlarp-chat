-- Free-plan quota reshuffle (2026-12-15):
--   * regular models on Free are unlimited (p_daily_limit null);
--   * coding mode / the coding model on Free is capped per rolling week
--     (p_coding_weekly_limit, default 50 in the app);
--   * paid plans keep their daily limits (p_coding_weekly_limit null).
-- The reservation stays atomic under the per-user advisory lock.

drop function if exists chat.reserve_usage(uuid, integer, integer, uuid, text, text, text, boolean, text[]);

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
      and (mode = 'coding' or model = 'larp-1-coder')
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
