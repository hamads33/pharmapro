# Use a dedicated short working directory on Windows. This builds unsigned APKs for offline signing.
param([Parameter(Mandatory)][ValidateSet("owner-app","admin-app")]$App,
[Parameter(Mandatory)][string]$BuildDir,[Parameter(Mandatory)][string]$OutputDir,
[string]$Template,[switch]$ReuseModules)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$src=Join-Path $PSScriptRoot $App
$config=(Get-Content "$src/app.json" -Raw | ConvertFrom-Json).expo
$tools=Join-Path $env:ANDROID_HOME 'build-tools/35.0.0'
$dest=(New-Item -ItemType Directory -Force -Path $OutputDir).FullName
$build=(New-Item -ItemType Directory -Force -Path $BuildDir).FullName
if($build.Length -gt 55 -or $build -eq $src){throw "Use a short, separate build path"}
if(Get-ChildItem -LiteralPath $build -Force){
 if(!(Test-Path "$build/app.json") -or (Get-Content "$build/app.json" -Raw | ConvertFrom-Json).expo.slug -ne $config.slug){throw "Unexpected build directory"}
}
$previousCI=$env:CI
$previousNodeEnv=$env:NODE_ENV
Push-Location $build
try {
 foreach($file in 'src','assets','App.tsx','index.ts','tsconfig.json','package-lock.json','package.json','app.json'){Copy-Item "$src/$file" . -Recurse -Force}
 if(!$ReuseModules){npm ci --prefer-offline --no-audit --no-fund}
 $env:CI='1'
 $env:NODE_ENV='production'
 $argsList=@('prebuild','--platform','android','--no-install')
 if($Template){$argsList+=@('--template',$Template)}
 & ./node_modules/.bin/expo.cmd @argsList
 $file='android/app/build.gradle'
 $gradle=Get-Content $file -Raw
 # Disallow Expo's default debug key on release. Restrict both native builds and packaged dependencies.
 $gradle=$gradle -replace '(?s)(release\s*\{[^{}]*?)signingConfig signingConfigs.debug','$1signingConfig null'
 if($gradle -notmatch '(?s)release\s*\{[^{}]*?signingConfig null'){throw "Unexpected signing settings"}
 if($gradle -notmatch 'abiFilters'){ $gradle=$gradle.Replace('defaultConfig {',"defaultConfig {`n        ndk { abiFilters 'arm64-v8a' }") }
 Set-Content $file $gradle -Encoding utf8
 Set-Location android
 & ./gradlew.bat :app:assembleRelease --max-workers=2 '-PnewArchEnabled=false' '-PreactNativeArchitectures=arm64-v8a'
 $apk='app/build/outputs/apk/release/app-release-unsigned.apk'
 $badging= & "$tools/aapt.exe" dump badging $apk
 if($badging[0] -notlike "*name='$($config.android.package)'*versionCode='$($config.android.versionCode)'*versionName='$($config.version)'*" -or ($badging -match 'application-debuggable|android.permission.(CAMERA|RECORD_AUDIO|SYSTEM_ALERT_WINDOW|ACCESS_FINE_LOCATION|ACCESS_COARSE_LOCATION)') -or !(($badging -match '^native-code:') -match "^native-code: 'arm64-v8a'\s*$")){throw "Unexpected APK manifest or ABI"}
 & "$tools/zipalign.exe" -c -P 16 4 $apk
 $output=Join-Path $dest "$($config.slug)-$($config.version)-arm64-unsigned.apk"
 python "$PSScriptRoot/verify-unsigned.py" $apk
 Copy-Item $apk $output
 Get-FileHash $output
} finally {
 $env:CI=$previousCI
 $env:NODE_ENV=$previousNodeEnv
 Pop-Location
}
