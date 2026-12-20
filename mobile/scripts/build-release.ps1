<#
.SYNOPSIS
  Builds the release Android package against the production API.

.DESCRIPTION
  Runs pub get + gen-l10n, then builds a release APK (or App Bundle) with
  --dart-define=API_BASE_URL=https://loyalty.oneco.solutions/api/v1 so the
  binary never falls back to any dev host. Pass -FcmProjectId/-FcmApiKey/
  -FcmAppId/-FcmSenderId (all four) to enable push — see docs/fcm.md.

  Signing comes from mobile/android/key.properties or the ANDROID_KEYSTORE_*
  environment variables — see docs/android-release.md. Without either, Gradle
  falls back to the debug key (fine for smoke tests, NEVER for Play uploads).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File mobile\scripts\build-release.ps1
  powershell -File mobile\scripts\build-release.ps1 -Target appbundle
  powershell -File mobile\scripts\build-release.ps1 -SplitPerAbi
  powershell -File mobile\scripts\build-release.ps1 -FcmProjectId p -FcmApiKey k -FcmAppId a -FcmSenderId s
#>
param(
    [ValidateSet('apk', 'appbundle')]
    [string]$Target = 'apk',

    # Smaller per-ABI APKs instead of one universal APK (APK target only).
    [switch]$SplitPerAbi,

    # FCM dart-defines (see docs/fcm.md): all four or none.
    [string]$FcmProjectId = '',
    [string]$FcmApiKey = '',
    [string]$FcmAppId = '',
    [string]$FcmSenderId = ''
)

$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

$fcm = @($FcmProjectId, $FcmApiKey, $FcmAppId, $FcmSenderId)
$set = @($fcm | Where-Object { $_ -ne '' })
if ($set.Count -ne 0 -and $set.Count -ne 4) {
    Write-Error 'FCM push needs all four dart-defines: -FcmProjectId -FcmApiKey -FcmAppId -FcmSenderId (or none).'
    exit 1
}

$api = 'https://loyalty.oneco.solutions/api/v1'
$dartDefines = @("--dart-define=API_BASE_URL=$api")
if ($set.Count -eq 4) {
    $dartDefines += @(
        "--dart-define=FCM_PROJECT_ID=$($fcm[0])",
        "--dart-define=FCM_API_KEY=$($fcm[1])",
        "--dart-define=FCM_APP_ID=$($fcm[2])",
        "--dart-define=FCM_SENDER_ID=$($fcm[3])"
    )
}

flutter pub get
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

flutter gen-l10n
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if ($Target -eq 'appbundle') {
    flutter build appbundle --release @dartDefines
} elseif ($SplitPerAbi) {
    flutter build apk --release --split-per-abi @dartDefines
} else {
    flutter build apk --release @dartDefines
}
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if ($set.Count -eq 4) {
    Write-Host 'FCM: push enabled (four dart-defines passed).'
} else {
    Write-Host 'FCM: push disabled (no dart-defines) — see docs/fcm.md.'
}

if ($Target -eq 'appbundle') {
    Write-Host "AAB: mobile\build\app\outputs\bundle\release\app-release.aab"
} else {
    Write-Host "APK: mobile\build\app\outputs\flutter-apk\app-release.apk"
}
Write-Host "Verify the signing before distributing:"
Write-Host "  apksigner verify --print-certs mobile\build\app\outputs\flutter-apk\app-release.apk"
