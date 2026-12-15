-- Local development seed. NEVER run against the shared cloud project.
-- Demo account: demo@mindlarp.local / demo-password-123

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change, email_change_token_new,
  email_change_token_current, phone_change, phone_change_token, reauthentication_token
)
values (
  '00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated',
  'demo@mindlarp.local',
  crypt('demo-password-123', gen_salt('bf')),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"full_name":"Demo User"}'::jsonb,
  now(),
  now(),
  '', '', '', '', '', '', '', ''
)
on conflict (id) do nothing;

insert into auth.identities (
  id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
)
values (
  gen_random_uuid(),
  '00000000-0000-0000-0000-000000000001',
  'demo@mindlarp.local',
  format(
    '{"sub":"%s","email":"%s","email_verified":true}',
    '00000000-0000-0000-0000-000000000001',
    'demo@mindlarp.local'
  )::jsonb,
  'email',
  now(),
  now(),
  now()
)
on conflict do nothing;

-- handle_new_user already created the settings row; upsert so the demo
-- account ends up as a service account (seed runs as the DB superuser).
insert into chat.settings (user_id, display_name, default_model, role)
values ('00000000-0000-0000-0000-000000000001', 'Demo User', 'larp-1', 'admin')
on conflict (user_id) do update
set role = 'admin',
    display_name = excluded.display_name,
    default_model = excluded.default_model;

insert into chat.projects (id, user_id, name, description, instructions, icon, color)
values (
  '00000000-0000-0000-0000-0000000000a1',
  '00000000-0000-0000-0000-000000000001',
  'Getting started',
  'A sample project to explore MindLarp Chat.',
  'You are helping with the MindLarp product. Be concise and practical.',
  'sparkles',
  'cobalt'
)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Local fixture for the canonical mindlarp schema. The billing migrations in
-- this repo already create it; this idempotent block only guarantees the demo
-- canonical account + identity link exist for local sign-in. Never seed
-- against the cloud project.
-- ---------------------------------------------------------------------------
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

alter table mindlarp.users enable row level security;
alter table mindlarp.usage_events enable row level security;
revoke all on all tables in schema mindlarp from anon, authenticated;
grant all on all tables in schema mindlarp to service_role;

insert into mindlarp.users (id, email)
values ('00000000-0000-0000-0000-000000000002', 'demo@mindlarp.local')
on conflict (id) do nothing;

insert into public.sso_identity_links (site_user_id, auth_user_id, email)
values (
  '00000000-0000-0000-0000-000000000002',
  '00000000-0000-0000-0000-000000000001',
  'demo@mindlarp.local'
)
on conflict (auth_user_id) do nothing;