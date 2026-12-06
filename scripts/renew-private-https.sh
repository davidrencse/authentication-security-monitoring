#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
exec 9>.secrets/tls-renew.lock
flock -n 9 || exit 0
bash scripts/refresh-tls-certificate.sh
compose=(sudo docker compose --env-file .secrets/ingress.env -f compose.oracle.yml -f compose.api.yml -f compose.https.yml)
"${compose[@]}" exec -T web nginx -t -q
"${compose[@]}" kill --signal HUP web
