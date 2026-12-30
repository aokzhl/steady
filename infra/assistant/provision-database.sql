-- Creates the role and the database of the Assistant for Compose and the stand. Safe to run again.
-- Apart from infra/postgres: Railway rebuilds and restarts the production PostgreSQL when that folder changes.
-- Production gets them by hand from provision-production.sh, the extension included: only a superuser may create it.
SELECT pg_advisory_lock(hashtext('steady:provision-services'));

SELECT $$CREATE ROLE assistant LOGIN PASSWORD 'steady-local-assistant'$$
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'assistant')
\gexec

SELECT 'CREATE DATABASE assistant OWNER assistant'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'assistant')
\gexec

REVOKE CONNECT ON DATABASE assistant FROM PUBLIC;

\connect assistant
CREATE EXTENSION IF NOT EXISTS vector;
