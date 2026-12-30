#!/usr/bin/env bash
# Reconstrói um banco VAZIO a partir das migrations e roda os testes de segurança.
# Uso local/CI apenas. NUNCA aponte para o Supabase real.
# Requer PostgreSQL com superusuário via variáveis PG* (PGHOST, PGUSER, PGPASSWORD).
set -euo pipefail
cd "$(dirname "$0")"
DB=ros_ci
psql -q -d postgres -v ON_ERROR_STOP=1 -c "drop database if exists $DB" -c "create database $DB"
psql -q -d "$DB" -v ON_ERROR_STOP=1 -f stub.sql
psql -q -d postgres -c "alter database $DB set search_path = \"\$user\", public, extensions"
for f in ../migrations/*.sql; do
  sed -E 's/^CREATE EXTENSION IF NOT EXISTS (pg_cron|pg_net).*;/-- stub/I' "$f" |
    psql -q -d "$DB" -v ON_ERROR_STOP=1 >/dev/null || { echo "FALHOU: $f"; exit 1; }
done
psql -q -d "$DB" -v ON_ERROR_STOP=1 -f security.sql
echo "OK: rebuild do zero e testes de segurança passaram"
