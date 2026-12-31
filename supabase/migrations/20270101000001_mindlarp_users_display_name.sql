-- Production's pre-existing mindlarp.users table requires display_name
-- (NOT NULL, no default). Keep fresh/local databases on the same shape so
-- admin subscription creation can always insert the canonical account.
alter table mindlarp.users
  add column if not exists display_name text not null default '';
