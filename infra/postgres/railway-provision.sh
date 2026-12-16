#!/usr/bin/env bash
# Runs once, when PostgreSQL initialises an empty Railway volume. The shared SQL
# creates the service roles and databases; Railway then gives each role its own
# generated password instead of the Compose one.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -f /steady/provision-services.sql

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v sso="$SSO_DB_PASSWORD" \
  -v focus="$FOCUS_DB_PASSWORD" \
  -v powersync="$POWERSYNC_DB_PASSWORD" <<'SQL'
ALTER ROLE sso PASSWORD :'sso';
ALTER ROLE focus PASSWORD :'focus';
ALTER ROLE powersync PASSWORD :'powersync';
SQL
