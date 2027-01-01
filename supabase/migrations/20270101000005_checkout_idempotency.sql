-- ---------------------------------------------------------------------------
-- Checkout idempotency + throttle (audit backlog 2027-01-01, item 1).
--
-- mindlarp.begin_checkout() serializes checkout creation per user with an
-- advisory lock, lazily expires stale pending orders, reuses a live pending
-- order for the same plan/amount/mode instead of creating a second RollyPay
-- payment, rejects a concurrent creation already in flight, and throttles to
-- at most 5 order creations per rolling 10 minutes.
-- ---------------------------------------------------------------------------

create or replace function mindlarp.begin_checkout(
  p_user_id uuid,
  p_plan_id text,
  p_amount integer,
  p_test_mode boolean,
  p_order_id text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, mindlarp
as $$
declare
  v_existing mindlarp.payment_orders%rowtype;
  v_recent integer;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 5));

  -- Lazy expiry: pending orders whose provider deadline passed, and pending
  -- rows abandoned mid-creation (no pay_url ever saved) older than 5 minutes.
  update mindlarp.payment_orders
  set status = 'expired', updated_at = now()
  where user_id = p_user_id
    and status = 'pending'
    and expires_at is not null
    and expires_at <= now();

  update mindlarp.payment_orders
  set status = 'creation_failed', updated_at = now()
  where user_id = p_user_id
    and status = 'pending'
    and pay_url is null
    and created_at < now() - interval '5 minutes';

  -- Reuse a fully-created, unexpired pending order for the same checkout.
  select * into v_existing
  from mindlarp.payment_orders
  where user_id = p_user_id
    and plan_id = p_plan_id
    and amount_rub = p_amount
    and test_mode = p_test_mode
    and status = 'pending'
    and pay_url is not null
    and provider_payment_id is not null
    and (expires_at is null or expires_at > now())
  order by created_at desc
  limit 1;

  if found then
    return jsonb_build_object(
      'reuse', true,
      'order_id', v_existing.order_id,
      'pay_url', v_existing.pay_url
    );
  end if;

  -- A concurrent click while the provider call is still in flight must not
  -- create a second order; the first row has no pay_url yet.
  select * into v_existing
  from mindlarp.payment_orders
  where user_id = p_user_id
    and plan_id = p_plan_id
    and amount_rub = p_amount
    and test_mode = p_test_mode
    and status = 'pending'
    and pay_url is null
    and created_at >= now() - interval '5 minutes'
  order by created_at desc
  limit 1;

  if found then
    return jsonb_build_object('in_progress', true, 'order_id', v_existing.order_id);
  end if;

  select count(*) into v_recent
  from mindlarp.payment_orders
  where user_id = p_user_id
    and created_at >= now() - interval '10 minutes';

  if v_recent >= 5 then
    return jsonb_build_object('throttled', true);
  end if;

  insert into mindlarp.payment_orders (
    order_id, user_id, plan_id, amount_rub, currency, status, test_mode
  ) values (
    p_order_id, p_user_id, p_plan_id, p_amount, 'RUB', 'pending', p_test_mode
  )
  returning id into v_id;

  return jsonb_build_object('reuse', false, 'id', v_id, 'order_id', p_order_id);
end;
$$;

revoke all on function mindlarp.begin_checkout(uuid, text, integer, boolean, text)
  from public, anon, authenticated;
grant execute on function mindlarp.begin_checkout(uuid, text, integer, boolean, text)
  to service_role;