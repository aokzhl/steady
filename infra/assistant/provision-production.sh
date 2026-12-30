#!/usr/bin/env bash
# Creates the role, the database and the extension of the Assistant in the PostgreSQL of Railway, and gives the
# role a new password, which goes to ASSISTANT_DB_PASSWORD of the service and is not shown. By hand, once before
# the first deployment of the service, and again on an empty volume: docs/assistant-production.md. The service has to
# be there, if only empty. Run again, also after a run that broke off, it only changes the password; the service
# takes the new one with its next deployment.
# Arguments go to each call of the Railway CLI, such as --project and --environment.
set -euo pipefail
cd "$(dirname "$0")"

password=$(openssl rand -hex 24)
{
  # A statement that fails would go to the log together with the password.
  echo "SET log_min_error_statement = panic; SET log_statement = 'none'; SET log_min_duration_statement = -1;"
  echo "SELECT 'CREATE ROLE assistant LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'assistant') \\gexec"
  echo "ALTER ROLE assistant PASSWORD '$password';"
  # It leaves the role that is there as it is.
  cat provision-database.sql
  echo "SELECT 'Готово: роль и база assistant, vector ' || extversion FROM pg_extension WHERE extname = 'vector';"
} | railway ssh --service postgres "$@" -- psql -X -qtA -v ON_ERROR_STOP=1 -U postgres -d postgres
printf %s "$password" | railway variable set ASSISTANT_DB_PASSWORD --stdin --skip-deploys --service assistant "$@"
