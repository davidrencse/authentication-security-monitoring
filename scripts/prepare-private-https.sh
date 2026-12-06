#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
[[ ! -L .secrets && ! -L .secrets/ingress ]] || exit 1
umask 077
mkdir -p .secrets/ingress
chmod 0700 .secrets
chmod 0755 .secrets/ingress
python3 <<'PY'
import ipaddress
import json
import re
import subprocess
from pathlib import Path

state = json.loads(subprocess.check_output(['tailscale', 'status', '--json']))
host = state['Self']['DNSName'].rstrip('.')
if host not in state.get('CertDomains', []) or not re.fullmatch(r'[a-z0-9.-]+\.ts\.net', host):
    raise SystemExit('An enabled Tailscale HTTPS hostname is required.')
address = subprocess.check_output(['tailscale', 'ip', '-4'], text=True).strip()
if ipaddress.ip_address(address) not in ipaddress.ip_network('100.64.0.0/10'):
    raise SystemExit('Unexpected Tailscale bind address.')
network = ipaddress.ip_network('172.30.90.0/29')
names = subprocess.check_output(['sudo', 'docker', 'network', 'ls', '--format', '{{.Name}}'], text=True).splitlines()
own = 'authentication-security-monitoring_ingress'
for name in names:
    details = json.loads(subprocess.check_output(['sudo', 'docker', 'network', 'inspect', name]))[0]
    for item in details.get('IPAM', {}).get('Config') or []:
        subnet = item.get('Subnet')
        if not subnet or ':' in subnet:
            continue
        if ipaddress.ip_network(subnet).overlaps(network):
            labels = details.get('Labels') or {}
            if name != own or subnet != str(network) or labels.get('com.docker.compose.project') != 'authentication-security-monitoring':
                raise SystemExit('Ingress subnet overlaps an existing Docker network.')
for route in json.loads(subprocess.check_output(['ip', '-j', '-4', 'route'])):
    destination = route.get('dst', 'default')
    if destination == 'default':
        continue
    if ipaddress.ip_network(destination, strict=False).overlaps(network):
        if own not in names or destination != str(network):
            raise SystemExit('Ingress subnet overlaps a host route.')
Path('.secrets/ingress.env').write_text(f'SENTINEL_TLS_HOST={host}\nSENTINEL_TLS_BIND_IP={address}\n')
PY
bash scripts/refresh-tls-certificate.sh
nginx_config=$(mktemp .secrets/ingress/nginx.XXXXXX)
trap 'rm -f -- "$nginx_config"' EXIT
install -m 0444 web/nginx.https.conf "$nginx_config"
mv -f -- "$nginx_config" .secrets/ingress/nginx.conf
trap - EXIT
sudo docker compose --env-file .secrets/ingress.env -f compose.oracle.yml -f compose.api.yml -f compose.https.yml config --quiet
printf 'Private HTTPS configuration prepared; containers not changed.\n'
