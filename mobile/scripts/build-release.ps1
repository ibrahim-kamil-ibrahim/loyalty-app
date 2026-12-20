<#
.SYNOPSIS
  Builds the release Android package against the production API.

.DESCRIPTION
  Runs pub get + gen-l10n, then builds a release APK (or App Bundle) with
  --dart-define=API_BASE_URL=https://loyalty.oneco.solutions/api/v1 so the
  binary never falls back to any dev host.

  Signing comes from mobile/android/key.properties or the ANDROID_KEYSTORE_*
  environment variables — see docs/android-release.md. Without either, Gradle
  falls back to the debug key (fine for smoke tests, NEVER for Play uploads).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File mobile\scripts\build-release.ps1
  powershell -File mobile\scripts\build-release.ps1 -Target appbundle
  powershell -File mobile\scripts\build-release.ps1 -SplitPerAbi
#>
param(
    [ValidateSet('apk', 'appbundle')]
    [string]$Target = 'apk',

    # Smaller per-ABI APKs instead of one universal APK (APK target only).
    [switch]$SplitPerAbi
)

$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

$api = 'https://loyalty.oneco.solutions/api/v1'

flutter pub get
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

flutter gen-l10n
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if ($Target -eq 'appbundle') {
    flutter build appbundle --release --dart-define="API_BASE_URL=$api"
} elseif ($SplitPerAbi) {
    flutter build apk --release --split-per-abi --dart-define="API_BASE_URL=$api"
} else {
    flutter build apk --release --dart-define="API_BASE_URL=$api"
}
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if ($Target -eq 'appbundle') {
    Write-Host "AAB: mobile\build\app\outputs\bundle\release\app-release.aab"
} else {
    Write-Host "APK: mobile\build\app\outputs\flutter-apk\app-release.apk"
}
Write-Host "Verify the signing before distributing:"
Write-Host "  apksigner verify --print-certs mobile\build\app\outputs\flutter-apk\app-release.apk"
