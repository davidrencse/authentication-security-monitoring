#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
command -v openssl >/dev/null
test -f compose.oracle.yml
test -f compose.api.yml
test -f .secrets/oracle-app-password

umask 077
mkdir -p .secrets
chmod 0700 .secrets
for secret_file in .secrets/jwt-secret .secrets/datadog-webhook-secret .secrets/wazuh-webhook-secret; do
  if [[ -L "$secret_file" ]]; then
    printf 'Refusing symbolic link: %s\n' "$secret_file" >&2
    exit 1
  fi
  if [[ ! -e "$secret_file" ]]; then
    (set -o noclobber; openssl rand -hex 32 > "$secret_file")
  fi
  if [[ ! -f "$secret_file" ]] || ! grep -Eq '^[0-9a-f]{64}$' "$secret_file" || [[ "$(wc -c < "$secret_file")" -ne 65 ]]; then
    printf 'Unexpected credential format; leaving contents unchanged: %s\n' "$secret_file" >&2
    exit 1
  fi
  chmod 0444 "$secret_file"
done

if ! grep -qxF '.secrets/' .gitignore 2>/dev/null; then
  printf '\n.secrets/\n' >> .gitignore
fi

sudo docker compose -f compose.oracle.yml -f compose.api.yml config --quiet
printf 'API configuration valid. Credentials prepared; API not built or started.\n'
