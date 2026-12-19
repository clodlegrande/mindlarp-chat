-- Remove unnecessary table-level privileges from browser-facing roles.
-- These roles do not need to create foreign keys, triggers, or truncate
-- application tables. RLS does not protect TRUNCATE.
revoke references, trigger, truncate
  on all tables in schema public
  from anon, authenticated;

alter default privileges in schema public
  revoke references, trigger, truncate on tables
  from anon, authenticated;
