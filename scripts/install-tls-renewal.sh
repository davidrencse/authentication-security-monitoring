#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
project=$(pwd -P)
[[ "$project" =~ ^[A-Za-z0-9_./-]+$ ]] || exit 1
service_user=$(stat -c '%U' "$project")
service_group=$(stat -c '%G' "$project")
[[ "$service_user" =~ ^[A-Za-z0-9_-]+$ && "$service_group" =~ ^[A-Za-z0-9_-]+$ ]] || exit 1
for lock_file in .secrets/tls-renew.lock .secrets/tls-certificate.lock; do
  [[ ! -L "$lock_file" ]] || exit 1
  if [[ -e "$lock_file" ]]; then
    [[ -f "$lock_file" ]] || exit 1
    sudo chown "$service_user:$service_group" "$lock_file"
    sudo chmod 0600 "$lock_file"
  fi
done
awk -v project="$project" -v service_user="$service_user" -v service_group="$service_group" '
  $0 == "[Service]" { print; print "User=" service_user; print "Group=" service_group; next }
  /^WorkingDirectory=/ { print "WorkingDirectory=" project; next }
  { print }
' deployment/tls-renewal.service | sudo tee /etc/systemd/system/authentication-security-tls-renewal.service >/dev/null
sudo chmod 0644 /etc/systemd/system/authentication-security-tls-renewal.service
sudo install -m 0644 deployment/tls-renewal.timer /etc/systemd/system/authentication-security-tls-renewal.timer
sudo systemd-analyze verify /etc/systemd/system/authentication-security-tls-renewal.service /etc/systemd/system/authentication-security-tls-renewal.timer
sudo systemctl daemon-reload
sudo systemctl enable --now authentication-security-tls-renewal.timer
