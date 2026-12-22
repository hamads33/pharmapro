# Run from goapp with prebuilt Linux test executables and the release directory.
param([Parameter(Mandatory)][string]$Tests,[Parameter(Mandatory)][string]$Release)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$name = 'pp-verify-' + [guid]::NewGuid().ToString('N')
docker run --network none --name $name -e POSTGRES_PASSWORD=$([guid]::NewGuid().ToString('N')) -d postgres:16-alpine
try {
  foreach ($item in 'api','licensing') { docker cp "$Release/$item" "${name}:/tmp/$item" }
  foreach ($item in 'auth','cloud','support','syncapi','license') { docker cp "$Tests/$item.test" "${name}:/tmp/$item.test" }
  docker cp ../database "${name}:/tmp/database"
  docker cp ops/provision.sql "${name}:/tmp/provision.sql"
  docker cp ops/check-isolation.sh "${name}:/tmp/check-isolation.sh"
  $runner=((Get-Content -Raw ops/integration.sh) -split "<<'TEST'\r?\n")[1] -replace '(?m)^TEST\s*$',''
  $runner="chmod +x /tmp/api /tmp/licensing /tmp/*.test`n"+$runner.Replace("`r",'')
  docker exec $name sh -ec $runner
} finally { docker rm -f $name }
