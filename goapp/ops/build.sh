#!/bin/sh
# Run in goapp. Output directory should be outside the source tree.
set -eu
test "$(go env GOVERSION)" = go1.27.5
out=${1:?supply an unused artifact directory}
mkdir "$out"
export CGO_ENABLED=0 GOOS=linux GOARCH=amd64 GOAMD64=v1
go mod verify
go build -mod=readonly -buildvcs=false -trimpath -ldflags='-s -w -buildid=' -o "$out/api" .
go build -mod=readonly -buildvcs=false -trimpath -ldflags='-s -w -buildid=' -o "$out/licensing" ./license
cp -R ../database/postgres ../database/license "$out/"
(cd "$out"; sha256sum api licensing */roles.sql */migrations/*.sql > SHA256SUMS; sha256sum -c SHA256SUMS)
