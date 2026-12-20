# Android release build (APK / AAB)

This guide turns the Flutter app in `mobile/` into a signed Android package for
the pilot and for Google Play.

> The release build signs with `android/key.properties` when that file exists.
> Without it, Gradle falls back to the debug key so `flutter run --release`
> still works — **never upload a debug-signed build to Play.**

## 1. One-time: create an upload keystore

Install a JDK 17+ (`java -version`). Then, from `mobile/android/`:

```bash
keytool -genkey -v \
  -keystore upload-keystore.jks \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -alias upload
```

- Keep `upload-keystore.jks` **out of git** (the repo already ignores `*.jks`
  and `*.keystore`).
- Store the passwords in a password manager. Losing this keystore means you
  cannot publish updates under the same app id.

## 2. One-time: point Gradle at the keystore

Create `mobile/android/key.properties` (git-ignored — `*.jks`, `*.keystore`
and `key.properties` are all ignored by this repo):

```properties
storePassword=YOUR_STORE_PASSWORD
keyPassword=YOUR_KEY_PASSWORD
keyAlias=upload
storeFile=/absolute/path/to/mobile/android/upload-keystore.jks
```

`storeFile` may be absolute, or relative to `mobile/android/app/` (for example
`../upload-keystore.jks`).

Do not commit this file. On a CI runner either write it from a secret before
building, or skip the file entirely and pass the same values as environment
variables (they win over the file):

| Variable | key.properties key |
| --- | --- |
| `ANDROID_KEYSTORE_PATH` | `storeFile` |
| `ANDROID_KEYSTORE_PASSWORD` | `storePassword` |
| `ANDROID_KEY_ALIAS` | `keyAlias` |
| `ANDROID_KEY_PASSWORD` | `keyPassword` |

Gradle fails fast with a clear message if a keystore path is configured but
one of the passwords/alias is missing.

## 3. Set the app version

Edit `mobile/pubspec.yaml`:

```yaml
version: 0.1.0+1   # <versionName>+<versionCode>
```

Increase `versionCode` for **every** upload; Play rejects a re-used code.

## 4. Build

The API base URL is baked in with `--dart-define`; the release default is the
production API (`https://loyalty.oneco.solutions`, `/api/v1` is accepted and
trimmed automatically). There is deliberately no localhost/emulator default.

Easiest — use the script (from the repo root or `mobile/`):

```powershell
powershell -ExecutionPolicy Bypass -File mobile\scripts\build-release.ps1            # universal APK
powershell -File mobile\scripts\build-release.ps1 -Target appbundle                  # Play bundle
powershell -File mobile\scripts\build-release.ps1 -SplitPerAbi                        # per-ABI APKs
```

Or by hand, from `mobile/`:

```bash
flutter pub get
flutter gen-l10n

# Universal APK (easy for pilot phones / direct install)
flutter build apk --release \
  --dart-define=API_BASE_URL=https://loyalty.oneco.solutions/api/v1

# App Bundle (required by Google Play)
flutter build appbundle --release \
  --dart-define=API_BASE_URL=https://loyalty.oneco.solutions/api/v1
```

Outputs:

| Artifact | Path |
| --- | --- |
| APK | `mobile/build/app/outputs/flutter-apk/app-release.apk` |
| AAB | `mobile/build/app/outputs/bundle/release/app-release.aab` |

Optional smaller per-ABI APKs:
`flutter build apk --release --split-per-abi`.

### Push notifications

Push is optional and stays disabled without Firebase values. To enable it, pass
the four Firebase dart-defines — either by hand:

```bash
flutter build appbundle --release \
  --dart-define=API_BASE_URL=https://loyalty.oneco.solutions/api/v1 \
  --dart-define=FCM_PROJECT_ID=… --dart-define=FCM_API_KEY=… \
  --dart-define=FCM_APP_ID=… --dart-define=FCM_SENDER_ID=…
```

or through the script (all four or none):

```powershell
powershell -File mobile\scripts\build-release.ps1 -FcmProjectId … -FcmApiKey … -FcmAppId … -FcmSenderId …
```

No `google-services.json` is required: the app initializes Firebase manually
from the dart-defines. Where the values come from, the VPS side and the SMS
fallback are covered in [`fcm.md`](./fcm.md).

## 5. Smoke-test the signed build

On a real phone, before handing it out (the full pass — camera, torch,
haptics, offline queue — is
[`checklists/mobile-device-test.md`](./checklists/mobile-device-test.md)):

- [ ] Install the APK and sign in with a pilot staff number.
- [ ] Award coins with the camera scan and with phone-number entry.
- [ ] Turn on airplane mode, award coins, confirm the **pending sync** badge,
      turn the network back on and confirm the badge clears.
- [ ] Redeem a service with internet on; confirm the offline explanation appears
      with internet off.
- [ ] Check Amharic and Afaan Oromoo rendering.
- [ ] Confirm the version name/code under Android Settings → App info.

## 6. Google Play checklist

Store listing and policy:

- [ ] Google Play Developer account (one-time fee) and app created.
- [ ] App name, short + full description (English; Amharic/Oromo optional).
- [ ] App icon (512×512 PNG), feature graphic (1024×500), phone screenshots.
- [ ] Privacy policy URL: `https://<domain>/en/legal/privacy`.
- [ ] Data safety form: account data (phone), app activity, device tokens;
      state that data is encrypted in transit and deletion is available in-app.
- [ ] Content rating questionnaire.
- [ ] Target audience and ads declaration (no ads).
- [ ] Confirm the target API level matches the current Play requirement.

Release:

- [ ] Upload the **signed AAB** to an internal/test track first.
- [ ] Opt in to **Play App Signing** (recommended) and keep the upload key safe.
- [ ] Provide release notes and a staged rollout (for example 20% → 100%).
- [ ] Test the Play-installed build on a device that had no prior install.
- [ ] Verify the privacy consent screen and in-app account deletion work.

## Common problems

| Symptom | Fix |
| --- | --- |
| `Keystore was tampered with, or password was incorrect` | Wrong password in `key.properties`. |
| `App bundle contains native code ... 16 KB` warning | Upgrade Flutter/plugins; re-check Play's 16 KB page-size requirement. |
| `versionCode ... already used` | Bump `+N` in `pubspec.yaml`. |
| Push never arrives | See [`fcm.md`](./fcm.md): backend credentials, `device_tokens` row, and the four `FCM_*` dart-defines. |
| Release install crashes but debug works | Check `key.properties`, shrinker rules, and plugin ProGuard requirements; run `flutter build apk --release` and read `adb logcat`. |
