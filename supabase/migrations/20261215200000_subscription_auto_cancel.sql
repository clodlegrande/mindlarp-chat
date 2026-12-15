-- Automatic subscription cancellation (2026-12-15).
--
-- Every subscription — RollyPay-paid AND admin-granted — expires on its
-- currentPeriodEnd. mindlarp.expire_overdue_subscriptions() flips overdue
-- active/trialing records to 'canceled'; it runs hourly via pg_cron when the
-- extension is available, and the chat also calls it lazily whenever it reads
-- an overdue billing record, so expiry never depends on the scheduler alone.

create or replace function mindlarp.expire_overdue_subscriptions()
returns integer
language plpgsql
security invoker
set search_path = pg_catalog, mindlarp
as $$
declare
  v_count integer;
begin
  update mindlarp.users
  set billing = billing || jsonb_build_object(
        'status', 'canceled',
        'cancelAtPeriodEnd', false
      ),
      updated_at = now()
  where billing->>'status' in ('active', 'trialing')
    and billing->>'currentPeriodEnd' is not null
    and billing->>'currentPeriodEnd' ~ '^\d{4}-\d{2}-\d{2}T'
    and (billing->>'currentPeriodEnd')::timestamptz <= now();

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function mindlarp.expire_overdue_subscriptions() from public, anon, authenticated;
grant execute on function mindlarp.expire_overdue_subscriptions() to service_role;

-- Hourly sweep when pg_cron is installed (Supabase: enable the extension in
-- Database → Extensions). Without it the chat's lazy expiry still applies.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule(
      'mindlarp-expire-subscriptions',
      '0 * * * *',
      $job$select mindlarp.expire_overdue_subscriptions()$job$
    );
  end if;
exception when others then
  raise notice 'pg_cron scheduling skipped: %', sqlerrm;
end;
$$;
