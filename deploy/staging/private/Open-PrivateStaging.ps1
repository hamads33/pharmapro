param(
    [Parameter(Mandatory = $true)] [ValidatePattern('^[a-zA-Z0-9.-]+$')] [string] $Server,
    [Parameter(Mandatory = $true)] [string] $KeyPath
)
$resolvedKey = (Resolve-Path -LiteralPath $KeyPath).Path
$ssh = Join-Path $env:WINDIR 'System32\OpenSSH\ssh.exe'
$arguments = @('-F', 'NUL', '-i', ('"' + $resolvedKey + '"'), '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30', '-N', '-L', '127.0.0.1:19443:127.0.0.1:19443', '-L', '127.0.0.1:19444:127.0.0.1:19444', "ubuntu@$Server")
$process = Start-Process -FilePath $ssh -ArgumentList $arguments -WindowStyle Hidden -PassThru
Write-Output "Private SSH tunnel starting (PID $($process.Id)). Owner: https://localhost:19443; vendor: https://localhost:19444."
Write-Output 'Requires an existing verified SSH host key. Do not disable host-key checking. Close this specific tunnel process when finished.'
