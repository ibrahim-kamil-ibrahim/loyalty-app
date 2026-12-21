# Push notifications (FCM) — wiring and readiness

What sends a push today: coins earned, redemption successful, coins about to
expire (daily job, 7 days ahead), a new active campaign, and Super Admin
broadcasts. Delivery is best-effort — a push failure never breaks the action
that triggered it, and dead tokens are pruned from `device_tokens` (batches of
up to 500 per FCM call).

Two independent transports:

- **FCM** — used only when credentials are configured; otherwise the console
  provider just logs `[dev push] N message(s) not delivered` (no content, no
  tokens).
- **SMS mirror** — `PushService.notifyUsers` fires the same event over SMS
  *first*, unconditionally, before touching FCM. `SmsService` skips itself
  unless `SMS_ENABLED=true` (and `SMS_PROVIDER=geezsms`). Enabling FCM does
  **not** disable the SMS path — keep both for the pilot.

## 1. Backend (VPS) — one of the credential styles

Provider selection (`createPushProvider()` in
`backend/src/push/push.provider.factory.ts`, wired by `push.module.ts`), in
order:

1. `FCM_SERVICE_ACCOUNT_JSON` — the service-account JSON as a **single-line
   string** (preferred with `docker-compose.vps.yml`, which passes it through).
2. `GOOGLE_APPLICATION_CREDENTIALS` — path to the JSON file (works in code;
   the compose file does not pass it — see option B below).
3. `FCM_PROJECT_ID` alone — workload identity / emulator only.

With none of them the console provider is used and nothing is delivered.
Present-but-unusable credentials (malformed JSON, missing `project_id` /
`client_email` / `private_key`) also fall back to the console provider with an
error log instead of failing every send at runtime — the JSON itself is never
logged. Selection and dead-token handling are covered by
`push.provider.factory.spec.ts` and `firebase-push.provider.spec.ts`.

### Option A (recommended): JSON string in `.env.prod`

Commands for the operator to run **on the VPS, inside `/opt/loyalty`** (shown
here for reference; they are not executed by this repo):

```bash
# 1. Firebase console → Project settings → Service accounts →
#    Generate new private key. Save the JSON (never commit it, never paste it
#    into chat, never echo it to the terminal/log).
cd /opt/loyalty

# 2. Flatten it to one line and append to .env.prod (do NOT print the value).
jq -c . ~/Downloads/service-account.json >> .env.prod
printf 'FCM_PROJECT_ID=%s\n' "$(jq -r .project_id ~/Downloads/service-account.json)" >> .env.prod
rm -f ~/Downloads/service-account.json

# 3. The file already holds secrets: keep it private.
chmod 600 .env.prod

# 4. Recreate only the backend container with the new env.
docker compose -f docker-compose.vps.yml --env-file .env.prod up -d backend
```

`.env.prod` is git-ignored (`.env.*` rule) — the JSON never enters the repo.

### Option B: mounted secret file (optional)

Only if you prefer a file over an inline JSON string. `docker-compose.vps.yml`
does not mount one today, so add both lines to the `backend` service:

```yaml
    environment:
      ...
      GOOGLE_APPLICATION_CREDENTIALS: /run/secrets/fcm-service-account.json
    volumes:
      - ./deploy/secrets:/run/secrets:ro
```

Then place the file and recreate (the file must exist **before** `up`, or
Docker creates a directory with that name):

```bash
cd /opt/loyalty
mkdir -p deploy/secrets
# move the downloaded JSON into deploy/secrets/fcm-service-account.json
chmod 600 deploy/secrets/fcm-service-account.json
docker compose -f docker-compose.vps.yml --env-file .env.prod up -d backend
```

### Verify

```bash
cd /opt/loyalty
docker compose -f docker-compose.vps.yml logs --tail 100 backend | grep -i 'push\|firebase'
```

- Misconfigured → you will see `[dev push] … (console provider).` lines.
- Configured → those lines disappear; failures (if any) appear as
  `push failed: <code>` or `push delivery failed: <reason>` warnings —
  never as a crash of the business action.
- End-to-end: sign in on a phone (with the FCM dart-defines below), earn coins
  or send a Broadcast from `/admin/broadcast`, and confirm the notification
  arrives. A row must exist in `device_tokens` for the user.

## 2. Mobile — dart-defines (no `google-services.json`)

The Flutter app initializes Firebase **manually** from build-time defines
(`mobile/lib/features/push/push_service.dart`); the Android project has no
google-services plugin, so nothing else is needed:

| dart-define | Where it comes from (Firebase console) |
| --- | --- |
| `FCM_PROJECT_ID` | Project settings → General → Project ID |
| `FCM_API_KEY` | Your Android app (`et.loyalty.loyalty`) config |
| `FCM_APP_ID` | Your Android app config (`1:…:android:…`) |
| `FCM_SENDER_ID` | Your Android app config (Cloud Messaging) |

Create the Android app in the Firebase project with package name
**`et.loyalty.loyalty`** if it does not exist yet.

```bash
flutter build apk --release \
  --dart-define=API_BASE_URL=https://loyalty.oneco.solutions/api/v1 \
  --dart-define=FCM_PROJECT_ID=… --dart-define=FCM_API_KEY=… \
  --dart-define=FCM_APP_ID=… --dart-define=FCM_SENDER_ID=…
```

Without the FCM defines `PushService.enabled` is false: nothing is
initialized, registration is skipped, and the app behaves exactly the same —
push is strictly opt-in per build. On sign-in the app requests permission,
fetches the registration token and registers it via
`POST /api/v1/notifications/devices`; it unregisters on logout.

### Message handling (all three app states)

`PushHost` (`mobile/lib/features/push/push_host.dart`), mounted once by
`MaterialApp.router(builder: …)` in `app.dart`, wires everything:

- **Foreground** — `onMessage` shows an in-app banner (title + body) that
  auto-dismisses after 6 s; tapping it opens `/notifications`.
- **Background** — the system tray shows the message (FCM default display);
  `onMessageOpenedApp` opens `/notifications` when the user taps it.
- **Terminated** — `main()` initializes Firebase before `runApp` (only when
  the dart-defines are present), so `getInitialMessage()` can read the launch
  message and open `/notifications`.
- **Channel** — background/terminated notifications post to the
  `loyalty_updates` channel (`PushService.channelId`, kept in sync with
  `ANDROID_NOTIFICATION_CHANNEL_ID` in the backend). `MainActivity` creates it
  over the `loyalty/push` method channel with a name from the en/am/om ARB
  files, following the in-app language.
- **Token refresh** — `onTokenRefresh` re-registers the new token, but only
  while a session exists (otherwise the call would bounce off the auth guard).

All Firebase calls go through the `MessagingFacade` seam, so
`mobile/test/push_test.dart` covers registration, permission denial, failure
paths, all three states, the banner and token refresh without Firebase.

## 3. SMS fallback stays on

- `PushService.notifyUsers` mirrors every event to SMS **before** FCM, so a
  user with no device (or a failed push) still gets the text.
- The mirror is a no-op while `SMS_ENABLED` is not `true` — see the
  "SMS (GeezSMS)" section of the root README for the one-shot live test rules
  (one authorized recipient, no IP-whitelist changes, token only from env).

## 4. Readiness checklist

- [ ] Service account JSON in `.env.prod` (chmod 600) **or** mounted file + compose edit
- [ ] `FCM_PROJECT_ID` set, backend container recreated
- [ ] Logs show no `[dev push] … (console provider).` lines
- [ ] Android app registered in Firebase under `et.loyalty.loyalty`
- [ ] Release APK/AAB built with all four `FCM_*` dart-defines
- [ ] Phone receives a push after earning coins (and a row exists in `device_tokens`)
- [ ] Foreground banner appears in-app; tapping a tray notification opens `/notifications`
- [ ] SMS mirror still behaves (enabled only for the authorized test recipient)
