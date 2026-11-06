#!/usr/bin/env bash
set -euo pipefail
if [[ ${1:-validate} != run ]]; then
  printf '%s\n' 'Validation only; no process launched. See README for explicit run gates.'
  exit 0
fi
shift
exec python3 "$(dirname "$0")/watchdog.py" "$@"
