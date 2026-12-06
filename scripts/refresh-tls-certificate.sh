#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
test -f .secrets/ingress.env
source .secrets/ingress.env
[[ "$SENTINEL_TLS_HOST" =~ ^[a-z0-9.-]+\.ts\.net$ ]] || exit 1
[[ ! -L .secrets && ! -L .secrets/tls ]] || exit 1
umask 077
exec 8>.secrets/tls-certificate.lock
flock 8
mkdir -p .secrets/tls
chmod 0755 .secrets/tls
certificate_dir=$(mktemp -d .secrets/tls/refresh.XXXXXX)
trap 'rm -f -- "$certificate_dir/fullchain.pem" "$certificate_dir/privkey.pem"; rmdir -- "$certificate_dir"' EXIT
sudo tailscale cert --min-validity=48h --cert-file "$certificate_dir/fullchain.pem" --key-file "$certificate_dir/privkey.pem" "$SENTINEL_TLS_HOST"
sudo chown "$(id -u):$(id -g)" "$certificate_dir/fullchain.pem" "$certificate_dir/privkey.pem"
openssl x509 -in "$certificate_dir/fullchain.pem" -noout -checkhost "$SENTINEL_TLS_HOST"
openssl x509 -in "$certificate_dir/fullchain.pem" -noout -checkend 86400
openssl verify -CApath /etc/ssl/certs -untrusted "$certificate_dir/fullchain.pem" "$certificate_dir/fullchain.pem"
certificate_key=$(openssl x509 -in "$certificate_dir/fullchain.pem" -pubkey -noout | openssl pkey -pubin -outform DER | sha256sum)
private_key=$(openssl pkey -in "$certificate_dir/privkey.pem" -pubout -outform DER | sha256sum)
[[ "$certificate_key" == "$private_key" ]] || exit 1
chmod 0444 "$certificate_dir/fullchain.pem" "$certificate_dir/privkey.pem"
mv -f -- "$certificate_dir/fullchain.pem" .secrets/tls/fullchain.pem
mv -f -- "$certificate_dir/privkey.pem" .secrets/tls/privkey.pem
