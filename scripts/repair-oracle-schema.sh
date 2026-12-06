#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

sudo docker compose -f compose.oracle.yml cp \
  api/sql/02_repair_alerts.sql oracle-db:/tmp/sentinel-repair-alerts.sql
sudo docker compose -f compose.oracle.yml cp \
  api/sql/tests/alerts_json.sql oracle-db:/tmp/sentinel-alerts-json-test.sql

sudo docker compose -f compose.oracle.yml exec -T oracle-db bash <<'CONTAINER'
set -euo pipefail
app_password="$(cat /run/secrets/oracle_app_password)"
sqlplus -L -s /nolog <<SQL
WHENEVER OSERROR EXIT FAILURE ROLLBACK
WHENEVER SQLERROR EXIT FAILURE ROLLBACK
SET ECHO OFF VERIFY OFF
CONNECT sentinel/"${app_password}"@//localhost:1521/FREEPDB1
@/tmp/sentinel-repair-alerts.sql
EXIT
SQL
CONTAINER
