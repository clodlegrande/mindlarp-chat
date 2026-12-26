-- The canonical billing account is accessed only by trusted server-side
-- code and the verified RollyPay webhook. Browser roles remain unprivileged.
grant usage on schema mindlarp to service_role;
grant select, update on table mindlarp.users to service_role;
