-- Creates the service roles and databases. Safe to run again on an existing volume.
SELECT pg_advisory_lock(hashtext('steady:provision-services'));

SELECT $$CREATE ROLE sso LOGIN PASSWORD 'steady-local-sso'$$
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'sso')
\gexec

SELECT 'CREATE DATABASE sso OWNER sso'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'sso')
\gexec

SELECT $$CREATE ROLE focus LOGIN PASSWORD 'steady-local-focus'$$
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'focus')
\gexec

SELECT 'CREATE DATABASE focus OWNER focus'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'focus')
\gexec

REVOKE CONNECT ON DATABASE sso, focus, postgres, template1 FROM PUBLIC;

-- PowerSync reads the Focus publication and keeps sync buckets in its own database.
SELECT $$CREATE ROLE powersync LOGIN REPLICATION PASSWORD 'steady-local-powersync'$$
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'powersync')
\gexec

SELECT 'CREATE DATABASE powersync_storage OWNER powersync'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'powersync_storage')
\gexec

GRANT CONNECT ON DATABASE focus TO powersync;
REVOKE CONNECT ON DATABASE powersync_storage FROM PUBLIC;
