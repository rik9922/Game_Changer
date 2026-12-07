#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CERT_DIR="${ROOT_DIR}/certs"
CERT_FILE="${CERT_DIR}/lan-cert.pem"
KEY_FILE="${CERT_DIR}/lan-key.pem"

if ! command -v mkcert >/dev/null 2>&1; then
  echo "ERROR: mkcert is not installed. Install with: brew install mkcert" >&2
  exit 1
fi

CAROOT="$(mkcert -CAROOT)"
if [[ ! -f "${CAROOT}/rootCA.pem" ]]; then
  echo "ERROR: Local mkcert Root CA is not installed yet." >&2
  echo "Run the following interactive command once to trust the local CA:" >&2
  echo "  mkcert -install" >&2
  exit 1
fi

mkdir -p "${CERT_DIR}"

LOCAL_HOSTNAME="$(scutil --get LocalHostName 2>/dev/null || hostname -s || echo 'localhost')"
LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"

HOSTS=("localhost" "127.0.0.1" "::1")
if [[ -n "${LOCAL_HOSTNAME}" ]]; then
  HOSTS+=("${LOCAL_HOSTNAME}.local")
fi
if [[ -n "${LAN_IP}" ]]; then
  HOSTS+=("${LAN_IP}")
fi

mkcert -cert-file "${CERT_FILE}" -key-file "${KEY_FILE}" "${HOSTS[@]}"

echo ""
echo "Generated local LAN TLS certificate for: ${HOSTS[*]}"
echo "Run Vite over LAN HTTPS with:"
echo "  VITE_HTTPS_CERT=${CERT_FILE} VITE_HTTPS_KEY=${KEY_FILE} pnpm --filter @camera-intel/web dev:lan"
echo "Root CA to share (read-only) with mobile test devices: ${CAROOT}/rootCA.pem"
