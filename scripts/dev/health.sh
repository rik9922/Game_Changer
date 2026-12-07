#!/usr/bin/env bash
set -euo pipefail

BASE_URL="http://${API_HOST:-127.0.0.1}:${API_PORT:-4000}"

echo "Checking ${BASE_URL}/health/live ..."
curl -fsS "${BASE_URL}/health/live"
echo ""

echo "Checking ${BASE_URL}/health/ready ..."
curl -fsS "${BASE_URL}/health/ready"
echo ""
