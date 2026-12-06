#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
if [[ -f .secrets/ingress.env ]]; then
  exec sudo docker compose --env-file .secrets/ingress.env -f compose.oracle.yml -f compose.api.yml -f compose.https.yml "$@"
fi
exec sudo docker compose "$@"
