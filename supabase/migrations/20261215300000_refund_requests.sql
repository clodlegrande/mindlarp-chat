-- Refund policy workflow (2026-12-15).
--
-- RollyPay has NO merchant refund API: refunds are executed in the RollyPay
-- dashboard and confirmed by the refund_request.completed / payment.refunded
-- callbacks. This table tracks the merchant-side lifecycle:
--   pending  → user requested a pro-rata refund (plan stays active)
--   approved → admin approved; plan canceled immediately; money to be sent
--              manually in the RollyPay dashboard
--   rejected → admin declined (plan untouched)
--   completed→ RollyPay confirmed the refund (webhook)

create table if not exists mindlarp.refund_requests (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references mindlarp.payment_orders (order_id) on delete cascade,
  user_id uuid not null references mindlarp.users (id) on delete cascade,
  amount_rub numeric(12, 2) not null check (amount_rub > 0),
  days_unused integer not null default 0,
  days_total integer not null default 0,
  reason text not null default '',
  requested_by text not null default 'user' check (requested_by in ('user', 'admin')),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists refund_requests_status_idx
  on mindlarp.refund_requests (status, created_at desc);
create unique index if not exists refund_requests_one_open_per_order
  on mindlarp.refund_requests (order_id)
  where status in ('pending', 'approved');

alter table mindlarp.refund_requests enable row level security;
revoke all on mindlarp.refund_requests from anon, authenticated;
grant all on mindlarp.refund_requests to service_role;

-- Complete open refund requests when RollyPay confirms the money movement.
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

    update mindlarp.refund_requests
    set status = 'completed', resolved_at = v_now, updated_at = v_now
    where order_id = p_order_id
      and status in ('pending', 'approved');
  end if;

  return true;
end;
$$;

revoke all on function mindlarp.apply_rollypay_event(text, text, text, numeric, text, boolean) from public, anon, authenticated;
grant execute on function mindlarp.apply_rollypay_event(text, text, text, numeric, text, boolean) to service_role;
