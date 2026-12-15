create table if not exists mindlarp.payment_orders (
  id uuid primary key default gen_random_uuid(),
  order_id text not null unique,
  user_id uuid not null references mindlarp.users(id) on delete cascade,
  plan_id text not null check (plan_id in ('pro', 'plus', 'studio')),
  amount_rub integer not null check (amount_rub > 0),
  currency text not null default 'RUB' check (currency = 'RUB'),
  status text not null default 'pending',
  provider_payment_id text unique,
  pay_url text,
  test_mode boolean not null default false,
  expires_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists payment_orders_user_created_idx
  on mindlarp.payment_orders (user_id, created_at desc);

alter table mindlarp.payment_orders enable row level security;
revoke all on mindlarp.payment_orders from anon, authenticated;
grant all on mindlarp.payment_orders to service_role;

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
      paid_at = case when p_status = 'paid' then coalesce(paid_at, v_now) else paid_at end,
      updated_at = v_now
  where id = v_order.id;

  if p_status = 'paid' and not p_test and v_order.status <> 'paid' then
    select case
      when billing->>'currentPeriodEnd' ~ '^\\d{4}-\\d{2}-\\d{2}T'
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
