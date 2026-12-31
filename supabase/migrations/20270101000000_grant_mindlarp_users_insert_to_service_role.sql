-- Admin subscription changes create a canonical mindlarp.users row when the
-- chat account has no linked MindLarp account yet. The service-role client
-- already has SELECT/UPDATE from 20261226100000, but INSERT was missing on
-- the shared production table, so PostgREST returned:
--   403 / 42501 permission denied for table users
grant usage on schema mindlarp to service_role;
grant select, insert, update on table mindlarp.users to service_role;
