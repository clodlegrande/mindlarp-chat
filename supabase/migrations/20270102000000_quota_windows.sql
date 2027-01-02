-- The API producer writes total_tokens. Legacy events have no token count.
alter table mindlarp.usage_events add column if not exists total_tokens bigint
  not null default 0 check (total_tokens >= 0);
alter table mindlarp.usage_events add column if not exists status integer not null default 200;
grant usage on schema mindlarp to service_role;
grant select (user_id,created_at,total_tokens,status) on mindlarp.usage_events to service_role;
alter table chat.usage_events add column if not exists reserved_tokens integer
  not null default 0 check (reserved_tokens >= 0);

-- Read both windows in one snapshot. The 5h window crosses Monday midnight.
-- Pending reservations count until settlement, or until they age out if the
-- server disappears. They are separate from the completed token statistics.
create or replace function chat.quota_windows(p_user_id uuid, p_account_id uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  with bounds as (
    select date_trunc('week', now() at time zone 'UTC') at time zone 'UTC' as monday,
           now() - interval '5 hours' as cutoff
  ), events as (
    select created_at, case when status = 'pending' then reserved_tokens else total_tokens end as tokens,
      (mode in ('coding','agent') or model = 'larp-1-coder') as coding
    from chat.usage_events, bounds
    where user_id = p_user_id and status <> 'error' and created_at >= least(monday,cutoff)
    union all
    select created_at, total_tokens, false from mindlarp.usage_events, bounds
    where user_id = p_account_id and status between 200 and 299 and created_at >= least(monday,cutoff)
  )
  select jsonb_build_object(
    'week', coalesce(sum(tokens) filter(where created_at >= monday),0),
    'coding', coalesce(sum(tokens) filter(where coding and created_at >= monday),0),
    'fiveHour', coalesce(sum(tokens) filter(where created_at > cutoff),0),
    'weekNext', (select monday + interval '168 hours' from bounds),
    'fiveHourNext', min(created_at) filter(where created_at > cutoff and tokens > 0) + interval '5 hours'
  ) from events cross join bounds;
$$;

-- Keep the previous RPC callable by the previous release during rollout.
create or replace function chat.reserve_usage_windows(
  p_user_id uuid, p_account_id uuid, p_week_limit integer,
  p_five_hour_limit integer, p_coding_limit integer,
  p_conversation_id uuid, p_provider text, p_model text, p_mode text, p_skills text[],
  p_input_tokens integer, p_output_tokens integer, p_steps integer
) returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  v_usage jsonb;
  v_id bigint;
  v_blocked jsonb;
  v_budget integer;
  v_coding boolean := p_mode in ('coding','agent') or p_model = 'larp-1-coder';
begin
  if p_user_id is null or p_account_id is null or coalesce(p_week_limit,0) < 1
     or coalesce(p_five_hour_limit,0) < 1 or p_coding_limit < 1
     or coalesce(p_input_tokens,0) < 1 or coalesce(p_output_tokens,0) < 1
     or coalesce(p_steps,0) < 1 then
    raise exception 'Invalid quota configuration';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  v_usage := chat.quota_windows(p_user_id, p_account_id);
  if not v_coding then p_coding_limit := null; end if;

  -- Require room for the prompt and at least one generated token.
  select jsonb_build_object('id',null,'used',used,'limit',ceiling,
    'window',period,'cap',cap,'retryAt',retry_at,'oversized',p_input_tokens >= ceiling)
  into v_blocked from (values
    ((v_usage->>'week')::bigint,p_week_limit,'week','total',(v_usage->>'weekNext')::timestamptz),
    ((v_usage->>'fiveHour')::bigint,p_five_hour_limit,'5h','total',(v_usage->>'fiveHourNext')::timestamptz),
    ((v_usage->>'coding')::bigint,p_coding_limit,'week','coding',(v_usage->>'weekNext')::timestamptz)
  ) as caps(used,ceiling,period,cap,retry_at)
  where used + p_input_tokens >= ceiling
  order by (p_input_tokens >= ceiling) desc, retry_at desc limit 1;
  if v_blocked is not null then return v_blocked; end if;

  v_budget := least(
    p_week_limit - (v_usage->>'week')::bigint,
    p_five_hour_limit - (v_usage->>'fiveHour')::bigint,
    p_coding_limit - (v_usage->>'coding')::bigint,
    (p_input_tokens::bigint + p_output_tokens) * p_steps
  );
  insert into chat.usage_events(user_id,conversation_id,provider,model,mode,agent_mode,skills,status,reserved_tokens)
  values(p_user_id,p_conversation_id,p_provider,p_model,p_mode,p_mode <> 'chat',coalesce(p_skills,'{}'),'pending',v_budget)
  returning id into v_id;
  return jsonb_build_object('id',v_id,'budget',v_budget,'used',(v_usage->>'week')::bigint + v_budget);
end;
$$;

revoke all on function chat.quota_windows(uuid,uuid),
  chat.reserve_usage_windows(uuid,uuid,integer,integer,integer,uuid,text,text,text,text[],integer,integer,integer)
  from public, anon, authenticated;
grant execute on function chat.quota_windows(uuid,uuid),
  chat.reserve_usage_windows(uuid,uuid,integer,integer,integer,uuid,text,text,text,text[],integer,integer,integer)
  to service_role;
