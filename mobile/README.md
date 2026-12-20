# Mobile — Loyalty Coin Platform (Flutter)

One Flutter app for both **client** and **staff** modes. The role in the auth
token decides which shell and which screens are visible; staff never get
dashboard/settings screens.

See the repo root [README](../README.md) for setup and [CLAUDE.md](../CLAUDE.md)
for the rules the app must respect (coins are computed server-side, tokens in
secure storage, etc.).

## Run

```bash
flutter pub get
flutter gen-l10n      # after editing lib/l10n/*.arb
flutter run
```

Checks:

```bash
flutter analyze
flutter test
```

## Layout

```
lib/
  main.dart                            entry point
  app.dart                             MaterialApp: theme, locales, delegates
  features/home/presentation/          localized shell (temporary landing screen)
  core/localization/                   Oromo fallback delegates for Flutter chrome
  l10n/                                ARB files: en, am, om
  l10n/generated/                      generated — git-ignored
test/                                  widget tests
```

## Localization

- ARB files: `lib/l10n/app_en.arb`, `app_am.arb`, `app_om.arb`.
- Run `flutter gen-l10n` after every edit (also runs on `flutter pub get`).
- Add every key to **all three** locales in the same change.
- Flutter has no Material translations for Afaan Oromoo; the fallback delegates
  keep framework chrome in English while app strings stay Oromo.

## Stack

`go_router` (navigation), `flutter_riverpod` (state), `dio` (HTTP),
`flutter_secure_storage` (tokens), `mobile_scanner` + `qr_flutter` (QR codes),
`connectivity_plus` (offline queue), `firebase_messaging` (push, optional).

The API base URL defaults to the production API
(`https://loyalty.oneco.solutions`) — there is deliberately no
localhost/emulator default. Override it at build time with
`--dart-define=API_BASE_URL=…`; release builds use
`https://loyalty.oneco.solutions/api/v1` (run `scripts/build-release.ps1`, see
`../docs/android-release.md`). Plain HTTP is allowed on Android only for
`10.0.2.2`/`localhost` (see
`android/app/src/main/res/xml/network_security_config.xml`); every other host
must use HTTPS.
