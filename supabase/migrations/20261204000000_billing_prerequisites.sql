-- Canonical MindLarp account schema — prerequisites for RollyPay billing.
-- Recreated 2026-12-15: this file was referenced by mindlarp-chat docs but
-- missing from every branch. Idempotent: safe on a project where the schema
-- already exists.

create schema if not exists mindlarp;
grant usage on schema mindlarp to service_role;
revoke all on schema mindlarp from anon, authenticated;

create table if not exists mindlarp.users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  billing jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists mindlarp.usage_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references mindlarp.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists usage_events_user_created_idx
  on mindlarp.usage_events (user_id, created_at desc);

alter table mindlarp.users enable row level security;
alter table mindlarp.usage_events enable row level security;
revoke all on all tables in schema mindlarp from anon, authenticated;
grant all on all tables in schema mindlarp to service_role;
