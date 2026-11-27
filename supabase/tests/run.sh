#!/usr/bin/env bash
# Runs the real migration against a throwaway local Postgres with Supabase stubs,
# then runs the family scenarios. Requires a local PostgreSQL server.
set -euo pipefail
cd "$(dirname "$0")"
DB=familyhub_test
PSQL=${PSQL:-psql}
$PSQL -q -c "drop database if exists $DB" -c "create database $DB" postgres
# pg_net / pg_cron are Supabase extensions; the stubs provide their functions instead
sed -e '/create extension if not exists pg_net/d' -e '/create extension if not exists pg_cron/d' \
  ../migrations/*.sql > /tmp/fh_migration.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase_stubs.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f /tmp/fh_migration.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f scenarios.sql
