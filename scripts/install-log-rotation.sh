#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
volume=$(sudo docker volume inspect --format '{{.Mountpoint}}' authentication-security-monitoring_security-logs)
docker_root=$(sudo docker info --format '{{.DockerRootDir}}')
resolved=$(sudo readlink -f "$volume")
expected="$docker_root/volumes/authentication-security-monitoring_security-logs/_data"
if [[ "$resolved" != "$expected" ]]; then
  printf 'Unexpected log volume path; installation stopped.\n' >&2
  exit 1
fi
sudo install -d -m 0700 /etc/authentication-security-monitoring /var/lib/authentication-security-monitoring
sudo tee /etc/authentication-security-monitoring/logrotate.conf >/dev/null <<EOF
"$resolved/auth.log" {
  daily
  maxsize 10M
  rotate 7
  missingok
  notifempty
  compress
  delaycompress
  create 0640 1000 1000
  sharedscripts
  postrotate
    /usr/bin/docker kill --signal=USR2 authentication-security-monitoring-api-1 >/dev/null
  endscript
}
EOF
sudo chmod 0600 /etc/authentication-security-monitoring/logrotate.conf
sudo install -m 0644 deployment/security-log-rotation.service /etc/systemd/system/authentication-security-log-rotation.service
sudo install -m 0644 deployment/security-log-rotation.timer /etc/systemd/system/authentication-security-log-rotation.timer
sudo systemd-analyze verify /etc/systemd/system/authentication-security-log-rotation.service /etc/systemd/system/authentication-security-log-rotation.timer
sudo logrotate --debug --state /var/lib/authentication-security-monitoring/logrotate.state /etc/authentication-security-monitoring/logrotate.conf
sudo systemctl daemon-reload
sudo systemctl enable --now authentication-security-log-rotation.timer
