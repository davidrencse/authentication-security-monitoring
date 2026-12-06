#!/usr/bin/env bash
# Prepare credentials and validate configuration. Does not pull or start images.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
command -v openssl >/dev/null
test -f compose.oracle.yml

umask 077
mkdir -p .secrets
chmod 0700 .secrets
for secret_file in .secrets/oracle-admin-password .secrets/oracle-app-password; do
  if [[ -L "$secret_file" ]]; then
    printf 'Refusing symbolic link: %s\n' "$secret_file" >&2
    exit 1
  fi
  if [[ ! -e "$secret_file" ]]; then
    (set -o noclobber; openssl rand -hex 24 > "$secret_file")
  fi
  if [[ ! -f "$secret_file" ]] || ! grep -Eq '^[0-9a-f]{48}$' "$secret_file" || [[ "$(wc -c < "$secret_file")" -ne 49 ]]; then
    printf 'Unexpected credential format; leaving contents unchanged: %s\n' "$secret_file" >&2
    exit 1
  fi
  # The private parent directory protects the files on the host. Read access
  # lets the Oracle container's non-root user read its mounted Compose secrets.
  chmod 0444 "$secret_file"
done

if ! grep -qxF '.secrets/' .gitignore 2>/dev/null; then
  printf '\n.secrets/\n' >> .gitignore
fi

sudo docker compose -f compose.oracle.yml config --quiet
printf 'Oracle configuration valid. Credentials prepared; database not started.\n'
