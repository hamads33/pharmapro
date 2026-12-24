#!/bin/sh
# Stage only. Does not install files in /opt or start host units.
set -eu
release=${1:?Linux release directory}
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
mkdir -p "$root/opt/pharmapro/current" "$root/usr/lib/systemd/system" "$root/etc/systemd/system"
cp -a /usr/lib/systemd/system/. "$root/usr/lib/systemd/system/"
install -m 0755 "$release/api" "$release/licensing" "$root/opt/pharmapro/current/"
install -m 0644 ops/*.service "$root/etc/systemd/system/"
systemd-analyze verify --root="$root" pharmapro@one.service pharmapro@two.service pharmapro@three.service pharmapro-licensing.service
