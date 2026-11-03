# DEVELOPMENT ONLY. Creates a self-signed code-signing certificate in the CURRENT USER's personal
# store (Cert:\CurrentUser\My). It is NEVER added to a trusted root store, so Windows (and
# SmartScreen) will report "unknown publisher" for anything signed with it - by design.
# Prints the thumbprint for dev-update-trust.json. Export with a password to a folder OUTSIDE Git.
param(
  [string]$Subject = 'CN=PharmaPro DEVELOPMENT ONLY - not for customers',
  [Parameter(Mandatory = $true)][string]$ExportPfx
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
if ([IO.Path]::GetFullPath($ExportPfx).StartsWith($repo, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Refusing to export a private key inside the repository.'
}
$cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $Subject `
  -CertStoreLocation Cert:\CurrentUser\My -KeyExportPolicy Exportable `
  -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256 -NotAfter (Get-Date).AddYears(1)
$pw = Read-Host -AsSecureString 'Password for the exported .pfx'
Export-PfxCertificate -Cert $cert -FilePath $ExportPfx -Password $pw | Out-Null
Write-Host "Thumbprint: $($cert.Thumbprint)"
Write-Host "Stored in Cert:\CurrentUser\My only (not trusted by Windows)."
Write-Host "Sign a development installer:"
Write-Host "  signtool sign /fd SHA256 /td SHA256 /tr http://timestamp.digicert.com /f `"$ExportPfx`" /p <password> <installer.exe>"
