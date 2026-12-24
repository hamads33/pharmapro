# Run from goapp. Pass two extracted Linux release directories.
param([Parameter(Mandatory)][string]$Previous,[Parameter(Mandatory)][string]$Candidate)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$name='pp-rehearse-'+[guid]::NewGuid().ToString('N')
docker run --pull=never -d --network none --memory=512m --memory-swap=512m --cpus=1 --name $name -e PP_REHEARSAL=disposable -e POSTGRES_PASSWORD=$([guid]::NewGuid().ToString('N')) pp-rehearsal:local
try {
 docker exec $name mkdir /lab
 docker cp "$Previous" "${name}:/lab/previous"
 docker cp "$Candidate" "${name}:/lab/candidate"
 docker cp ops "${name}:/lab/ops"
 $routes=Import-Csv ../docs/go-migration/FEATURE_PARITY_MATRIX.csv | Where-Object kind -eq HTTP | ForEach-Object {
  $site=if($_.source.StartsWith('apps/license-server/')){'vendor'}else{'one'}
  "$($_.id) $site $($_.operation.Replace(':id','00000000-0000-4000-8000-000000000001').Replace(':channel','stable'))"
 }
 if($routes.Count -ne 97){throw "Unexpected route inventory"}
 $routes | docker exec -i $name sh -c 'tr -d "\r" > /lab/routes'
 docker exec $name bash /lab/ops/rehearse.sh
} finally { docker rm -f $name }
