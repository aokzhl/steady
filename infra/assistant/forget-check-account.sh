#!/usr/bin/env bash
# Removes the account assistant-check@steady.test of `mise run assistant:production` from production, with its
# tasks and chats: docs/assistant-production.md. It can remove no other account. What the model has cost stays, for
# the limit of the month counts it. Safe to run again. Arguments go to the Railway CLI, such as --project.
set -euo pipefail

railway ssh --service postgres "$@" -- psql -X -qtA -v ON_ERROR_STOP=1 -U postgres -d sso <<'SQL'
SELECT (SELECT id FROM accounts WHERE email = 'assistant-check@steady.test') AS account \gset
\if :{?account}
\else
  \echo 'Такого аккаунта нет.'
  \quit
\endif

\connect focus
BEGIN;
DELETE FROM task_labels WHERE owner_id = :'account';
DELETE FROM labels WHERE owner_id = :'account';
DELETE FROM task_occurrences WHERE owner_id = :'account';
DELETE FROM tasks WHERE owner_id = :'account';
DELETE FROM projects WHERE owner_id = :'account';
DELETE FROM time_tool_results WHERE owner_id = :'account';
DELETE FROM profiles WHERE owner_id = :'account';
DELETE FROM task_operations WHERE owner_id = :'account';
DELETE FROM unsent_texts WHERE owner_id = :'account';
DELETE FROM text_indexes WHERE owner_id = :'account';
COMMIT;

\connect assistant
BEGIN;
DELETE FROM beta_accounts WHERE owner_id = :'account';
DELETE FROM consents WHERE owner_id = :'account';
DELETE FROM text_indexes WHERE owner_id = :'account';
DELETE FROM chats WHERE owner_id = :'account';
DELETE FROM message_days WHERE owner_id = :'account';
COMMIT;

-- The last: with it the others are found again if one of them has failed.
\connect sso
BEGIN;
DELETE FROM device_sessions WHERE account_id = :'account';
DELETE FROM email_codes WHERE email = 'assistant-check@steady.test';
DELETE FROM accounts WHERE id = :'account';
COMMIT;
\echo 'Аккаунт assistant-check@steady.test удалён.'
SQL
