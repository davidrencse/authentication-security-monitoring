#!/bin/sh
set -eu
test -n "${SENTINEL_TLS_HOST:-}"
response=$(
  printf 'GET /api/ready HTTP/1.1\r\nHost: %s\r\nConnection: close\r\n\r\n' "$SENTINEL_TLS_HOST" |
    timeout 8 openssl s_client -quiet -verify_return_error -verify_hostname "$SENTINEL_TLS_HOST" \
      -CAfile /etc/ssl/certs/ca-certificates.crt -servername "$SENTINEL_TLS_HOST" -connect 127.0.0.1:8443 2>/dev/null
) || exit 1
printf '%s\n' "$response" | head -n 1 | grep -q '^HTTP/1\.[01] 200 '
