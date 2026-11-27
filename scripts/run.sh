#!/usr/bin/env bash
# Linux/macOS helper:  ./scripts/run.sh smoke|mock|full [extra k6 args]
set -euo pipefail
cd "$(dirname "$0")/.."
mode="${1:-smoke}"; shift || true
mkdir -p reports
case "$mode" in
  smoke) k6 run -e SMOKE=true "$@" main.js ;;
  full)  k6 run "$@" main.js ;;
  mock)  node tools/mock-server.js & pid=$!; trap 'kill $pid' EXIT; sleep 1
         k6 run -e BASE_URL=http://localhost:8080 -e SMOKE=true -e SCENARIO_TIME_SECONDS=25 "$@" main.js ;;
  *) echo "usage: $0 smoke|mock|full [k6 args]"; exit 1 ;;
esac
