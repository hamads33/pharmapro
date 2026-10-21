#!/usr/bin/env bash
# Every 5 minutes from cron. Prints problems and exits 1 so cron mails them (or set ALERT_CMD,
# e.g. a webhook: ALERT_CMD='curl -fsS -X POST -d @- https://hooks.example/alert').
set -uo pipefail
problems=()
health=$(curl -fsS --max-time 5 "${API_HEALTH_URL:-http://127.0.0.1:4000/health}" 2>/dev/null) || problems+=("API health endpoint not answering")
[[ "$health" == *'"status":"ok"'* ]] || problems+=("API reports degraded: ${health:0:200}")
[[ "$health" == *'"status":"stale"'* || "$health" == *'"status":"inconsistent"'* ]] && problems+=("cloud data stale or inconsistent")
disk=$(df -P /var/lib/postgresql 2>/dev/null | awk 'NR==2 {print int($5)}'); [ "${disk:-0}" -lt 85 ] || problems+=("disk ${disk}% full")
mem=$(free -m | awk '/^Mem:/ {print $7}'); [ "${mem:-9999}" -gt 300 ] || problems+=("only ${mem} MB RAM available")
load=$(awk '{print $2}' /proc/loadavg); awk -v l="$load" -v c="$(nproc)" 'BEGIN { exit !(l > 1.5 * c) }' && problems+=("load $load")
last=$(ls -1t /var/backups/pharmapro/dumps/*.pgc 2>/dev/null | head -1)
[ -n "$last" ] && [ $(( $(date +%s) - $(stat -c %Y "$last") )) -lt 93600 ] || problems+=("no cloud backup in the last 26 hours")
walfail=$(psql -qAt -c "SELECT failed_count FROM pg_stat_archiver" 2>/dev/null || echo 0); [ "${walfail:-0}" = 0 ] || problems+=("WAL archiving failures: $walfail")
if [ ${#problems[@]} -gt 0 ]; then
  msg="PharmaPro $(hostname) $(date -Is): $(printf '%s; ' "${problems[@]}")"
  echo "$msg"; [ -n "${ALERT_CMD:-}" ] && echo "$msg" | eval "$ALERT_CMD"
  exit 1
fi
