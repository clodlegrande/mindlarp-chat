-- Fixes for mindlarp.apply_rollypay_event(), proven by the educational attack
-- in mindlarp-chat/scripts/security-audit.mjs (checks B12/B13), 2026-12-15.
--
-- Bug 1: a sandbox (test:true) paid event marked the order 'paid', so the
--        later REAL paid event hit the "status <> 'paid'" guard and never
--        activated the plan. Now paid_at is only stamped by real payments and
--        the grant guard treats a test-only 'paid' as unpaid.
-- Bug 2: the currentPeriodEnd regex used '^\\d{4}' (escaped backslash under
--        standard_conforming_strings), which never matches an ISO timestamp,
--        so renewals always extended from now() instead of stacking onto the
--        remaining paid period. Now '^\d{4}'.

create or replace function mindlarp.apply_rollypay_event(
  p_order_id text,
  p_payment_id text,
  p_status text,
  p_amount numeric,
  p_currency text,
  p_test boolean
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, mindlarp
as $$
declare
  v_order mindlarp.payment_orders%rowtype;
  v_now timestamptz := now();
  v_period_end timestamptz;
begin
  if p_status not in ('created', 'processing', 'paid', 'canceled', 'expired', 'chargeback', 'refunded') then
    return false;
  end if;

  select * into v_order
  from mindlarp.payment_orders
  where order_id = p_order_id
  for update;

  if not found
     or v_order.currency <> p_currency
     or v_order.amount_rub::numeric <> p_amount
     or (v_order.provider_payment_id is not null and v_order.provider_payment_id <> p_payment_id) then
    return false;
  end if;

  update mindlarp.payment_orders
  set provider_payment_id = p_payment_id,
      status = p_status,
      test_mode = p_test,
      paid_at = case
        when p_status = 'paid' and not p_test then coalesce(paid_at, v_now)
        else paid_at
      end,
      updated_at = v_now
  where id = v_order.id;

  -- Grant only for a real payment, and only once: an order already really
  -- paid (paid_at set) must not grant again even if a test event flips
  -- test_mode afterwards. A test-only 'paid' does not block the real one.
  if p_status = 'paid' and not p_test
     and (v_order.status <> 'paid' or (v_order.test_mode and v_order.paid_at is null)) then
    select case
      when billing->>'currentPeriodEnd' ~ '^\d{4}-\d{2}-\d{2}T'
      then (billing->>'currentPeriodEnd')::timestamptz
      else null
    end
    into v_period_end
    from mindlarp.users
    where id = v_order.user_id
    for update;

    v_period_end := greatest(coalesce(v_period_end, v_now), v_now) + interval '1 month';

    update mindlarp.users
    set billing = jsonb_build_object(
      'status', 'active',
      'planId', v_order.plan_id,
      'currentPeriodEnd', v_period_end,
      'cancelAtPeriodEnd', false,
      'provider', 'rollypay',
      'paymentId', p_payment_id
    ),
    updated_at = v_now
    where id = v_order.user_id;
  elsif p_status in ('refunded', 'chargeback') then
    update mindlarp.users
    set billing = billing || jsonb_build_object(
      'status', 'inactive',
      'currentPeriodEnd', v_now,
      'cancelAtPeriodEnd', false
    ),
    updated_at = v_now
    where id = v_order.user_id
      and billing->>'paymentId' = p_payment_id;
  end if;

  return true;
end;
$$;

revoke all on function mindlarp.apply_rollypay_event(text, text, text, numeric, text, boolean) from public, anon, authenticated;
grant execute on function mindlarp.apply_rollypay_event(text, text, text, numeric, text, boolean) to service_role;
