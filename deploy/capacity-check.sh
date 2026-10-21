#!/usr/bin/env bash
# READ-ONLY capacity report for a server that may host PharmaPro (M4C). Changes nothing.
# Run it on the candidate server (e.g. the Lightsail instance) BEFORE any installation and attach
# the output to the go/no-go decision. Thresholds are conservative for the pilot workload.
set -uo pipefail
echo "== PharmaPro capacity check $(date -Is) on $(hostname)"
echo "-- CPU"; nproc; uptime
echo "-- Memory (MB)"; free -m
echo "-- Disk"; df -h / /var 2>/dev/null
echo "-- Top memory users"; ps -eo pid,comm,rss,%cpu --sort=-rss | head -12
echo "-- Load over 1 minute (vmstat 5 x 12)"; vmstat 5 12 2>/dev/null | tail -12
echo "-- Listening services"; (ss -ltnp 2>/dev/null || netstat -ltnp 2>/dev/null) | head -30
echo "-- MariaDB / MySQL present?"; pgrep -a mysqld || pgrep -a mariadbd || echo none
echo "-- PostgreSQL present?"; pgrep -a postgres | head -3 || echo none
avail=$(free -m | awk '/^Mem:/ {print $7}')
diskfree=$(df -Pm / | awk 'NR==2 {print $4}')
load=$(awk '{print $2}' /proc/loadavg)
cpus=$(nproc)
echo "== Verdict (needs: >= 1200 MB available RAM, >= 10240 MB free disk, 5-min load < 0.7 x CPUs)"
ok=1
[ "${avail:-0}" -ge 1200 ] || { echo "FAIL: only ${avail} MB RAM available"; ok=0; }
[ "${diskfree:-0}" -ge 10240 ] || { echo "FAIL: only ${diskfree} MB disk free"; ok=0; }
awk -v l="$load" -v c="$cpus" 'BEGIN { exit !(l < 0.7 * c) }' || { echo "FAIL: 5-minute load ${load} on ${cpus} CPUs"; ok=0; }
if [ $ok -eq 1 ]; then echo "CAPACITY OK for the pilot (still needs owner/operator authorisation)"; else echo "CAPACITY NOT SUFFICIENT: use a separate server or managed PostgreSQL"; fi
exit $((1 - ok))
