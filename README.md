# WAFA Platform

Multi-business loyalty system for Ethiopia. Each business issues its own coins
(e.g. **History Coins**); customers collect coins at a business and redeem them
for that business's services. Coins are **not cash** and **cannot move between
businesses**.

> **Status: pilot-ready.** Backend, web consoles, and the mobile app are built
> and covered by unit, integration and e2e tests. The History Hotel pilot
> rehearses the full owner → staff → client → reports loop
> (`backend/test/pilot.e2e-spec.ts`). See [docs/pilot-checklist.md](./docs/pilot-checklist.md)
> for launch, monitoring and weekly metrics.

## What's in the repo

```
backend/   NestJS 12 + Prisma 7 + PostgreSQL REST API (Swagger, health check)
web/       Next.js 16 App Router + Tailwind 4 (owner & super admin consoles)
mobile/    Flutter 3.47 single app (client + staff modes), en/am/om
docs/      role guides, Android release, pilot checklist
docker-compose.yml        PostgreSQL 17 for local development
docker-compose.prod.yml   PostgreSQL + API + web + Nginx (TLS) + Certbot
deploy/nginx/             reverse-proxy templates (HTTP bootstrap + HTTPS app)
CLAUDE.md                 Roles, rules, stack, conventions
```

- API: `http://localhost:3001/api/v1`
- Swagger UI: `http://localhost:3001/docs`
- Web: `http://localhost:3000` → redirects to `/en` (also `/am`, `/om`)
- PostgreSQL: `localhost:5432` (user `loyalty`, db `loyalty`)

The web landing page is localized; the admin and owner portals are fully built
(see the portal sections below), and the mobile app is the client/staff
experience. All three share one API and one PostgreSQL database.

### Repository layout (detailed)

```
backend/src/
  admin/           Super Admin console: business approve/suspend, stats,
                  audit logs, fraud flags, notifications/broadcast, SMS test
  audit/          Audit service (insert-only audit log writer)
  auth/           phone/password + email/password sign-in, register, refresh,
                  token rotation, phone-OTP verification
  businesses/     business CRUD, admin business management
  campaigns/      campaign CRUD
  cards/          physical card management
  client/         client-facing endpoints (join business, services, redemptions, profile)
  coin-engine/    client QR/redemption, staff earn (server-computed coins),
                  staff redemption confirm, expiry job, fraud checks
  coin-rules/     coin rule CRUD + per-rule limits (etb_per_coin, bonus,
                  daily limit, join bonus)
  common/         apiError, pagination (cursor), phone normalization,
                  JWT/roles/tenant guards and testing helpers
  customers/      owner customer list with filters (search, status, app
                  status, language, SMS opt-out, balance range, join dates,
                  visit frequency), add-customer (phone only), wallet
                  activation
  fraud-flags/    advisory fraud flag management
  health/         health endpoint
  privacy/        consent + account deletion
  push/           FCM + console push providers, PushService (best-effort
                  delivery, dead-token pruning), device registration API
  prisma/         PrismaService
  reports/        reports service (daily/weekly/monthly + CSV export)
  services/       service CRUD with image upload
  sms/            SmsService (console | geezsms) powering OTP + notification mirrors
  staff-management/ staff onboarding (create/deactivate, reset password)
  staff-shift/    shift management
  subscriptions/  subscription CRUD
  tenancy/        business access checks (TenantGuard)
  transactions/   transaction list/query endpoints
  uploads.ts      uploaded service images
backend/test/     unit (Vitest), int (real DB) and e2e (platform flows) specs

web/
  app/[locale]/   landing, legal pages, owner portal, super admin portal
  lib/api/       typed API client generated from the live Swagger spec
  messages/      en/am/om translations (web)

mobile/
  lib/           Flutter app: auth (phone/password, OTP, consent), client
                 and staff shells, wallet/redeem flows, push handling,
                 app lock (PIN/biometric), en/am/om l10n
  test/         unit/widget tests

docs/            role guides, Android release, pilot checklist, FCM wiring
scripts/         DB backup script
deploy/nginx/   reverse-proxy templates
```

## Architecture

```
            ┌─────────────────────────────┐
 mobile ───▶ │  REST API (NestJS, :3001)  │ ──▶ PostgreSQL
 (Flutter) │  • auth, coin engine, admin, │   (Prisma 7)
 web ───▶ │  owner/super-admin portals │   (one shared DB)
 (Next.js)│  • push (FCM/console) + SMS
            └─────────────────────────────┘
                ▲
        web + mobile both call the same API.
        Coins are always computed server-side from the append-only
        ledger (transactions); wallets are a cache of the SUM.
```

Domain flow: a staff member scans a client's identity QR and enters an ETB
amount → the API computes `coins = floor(amount_etb / etb_per_coin * bonus_multiplier)`
(capped per day by the business rule) and appends an `EARN` ledger row → a
client redeems a service via a single-use, 5-minute redemption code → staff
confirms the code → coins are deducted by appending a `REDEEM` ledger row →
reports/expiry jobs read the ledger. The ledger is append-only; corrections
are new `ADJUST` rows (Super Admin only).

## Prerequisites

| Tool | Version |
| --- | --- |
| Node.js | 22+ (24 recommended) |
| npm | 10+ |
| Docker Desktop (or Docker Engine + Compose) | current |
| Flutter | 3.47+ (Dart 3.13+) |
| Android Studio / Xcode | for running the mobile app |

## Setup

### 1. Install dependencies

From the repo root:

```bash
npm run setup
```

This installs the root tooling plus `backend/` and `web/` dependencies.

### 2. Configure environment

```bash
# Windows PowerShell
Copy-Item .env.example .env
Copy-Item backend/.env.example backend/.env

# macOS / Linux
cp .env.example .env
cp backend/.env.example backend/.env
```

`.env` (root) only overrides Docker Compose defaults and is optional. The
backend `.env` contains the `DATABASE_URL`, API port, CORS origins, and
placeholder JWT secrets. Generate real secrets with `openssl rand -hex 32`
before deploying anywhere.

### 3. Start PostgreSQL

```bash
npm run db:up      # docker compose up -d postgres
npm run db:logs    # optional: follow logs
```

The container has a healthcheck; `docker compose ps` should show `healthy`.

### 4. Create the schema

```bash
npm run prisma:generate
npm run prisma:migrate -- --name init
```

`prisma:generate` creates the client in `backend/src/generated/prisma`
(git-ignored). Rerun it after pulling any schema change.

### 4b. Seed dev data (optional)

```bash
npm run prisma:seed
```

Creates a super admin, the **History Hotel** business with its owner, 2 staff,
5 services, and 3 clients with EARN/REDEEM/EXPIRE/ADJUST transactions, plus an
active multiplier campaign, an active subscription, sample notifications and one
open fraud flag (so the admin pages have data to show). Every seeded user shares
the password `Dev12345!` (override with `SEED_PASSWORD` for a real pilot). The
script wipes the tables it fills first, so it is safe to re-run — but only on a
development or fresh pilot database.

### 5. Run API + web

```bash
npm run dev        # API on :3001, web on :3000
```

Open:

- `http://localhost:3001/api/v1/health` → `{ "status": "ok", ... }`
- `http://localhost:3001/docs` → Swagger UI
- `http://localhost:3000` → `/en`; switch language in the header

### 6. Run the mobile app

```bash
cd mobile
flutter pub get
flutter gen-l10n
flutter run
```

The app is the client experience: language picker → phone + password sign-in →
client shell (wallets, Discover, business detail, QR code, redeem flow, History,
Notifications, Profile). New clients sign up with their full name, phone number
and a 6-digit password. Roles are read from `/me`: a STAFF account lands in
staff mode instead (scan client QR → amount → award, with an offline queue;
verify redemption; shift history).

The API base URL defaults to the production API
(`https://loyalty.oneco.solutions`) — there is no localhost/emulator default.
To point a dev run at a local backend, override it explicitly (plain HTTP is
only allowed for `10.0.2.2`/`localhost`, see
`mobile/android/app/src/main/res/xml/network_security_config.xml`):

```bash
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:3001
```

Release builds are built with
`--dart-define=API_BASE_URL=https://loyalty.oneco.solutions/api/v1` — use
`mobile/scripts/build-release.ps1` or the commands in
[`docs/android-release.md`](docs/android-release.md).

## Common commands

| Task | Command |
| --- | --- |
| API + web dev servers | `npm run dev` |
| API only | `npm run dev:api` |
| Web only | `npm run dev:web` |
| Build API + web | `npm run build` |
| Lint API + web | `npm run lint` |
| API unit tests | `npm test` |
| API e2e tests | `npm --prefix backend run test:e2e` (platform flows need `TEST_DATABASE_URL`) |
| API integration tests (races, real DB) | `npm --prefix backend run test:int` |
| Reset database (destroys data) | `npm run db:reset` |
| Load/refresh dev seed data | `npm run prisma:seed` |
| Prisma Studio | `npm run prisma:studio` |
| Web build check | `npm --prefix web run build` |
| Flutter checks | `cd mobile && flutter analyze && flutter test` |
| Database backup | `npm run db:backup` |

After `db:reset`, rerun steps 4 and 4b (migrate, then seed) to rebuild the
schema and dev data.

## Environment variables

| Variable | Where | Purpose |
| --- | --- |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` / `POSTGRES_PORT` | root `.env` (optional) | Docker Compose database |
| `PORT` | `backend/.env` | API port (default 3001) |
| `DATABASE_URL` | `backend/.env` | Prisma/PostgreSQL connection string |
| `CORS_ORIGINS` | `backend/.env` | Comma-separated allowed origins |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | `backend/.env` | JWT signing secrets — replace the placeholders (`openssl rand -hex 32`) |
| `JWT_ACCESS_TTL` / `JWT_REFRESH_TTL` | `backend/.env` | Access (15m) and refresh (30d) lifetimes |
| `OTP_TTL_SECONDS` | `backend/.env` | Phone OTP lifetime (default 300) |
| `SMS_ENABLED` | `backend/.env` | `true` enables real SMS (OTP + notification events); `false` skips safely |
| `SMS_PROVIDER` | `backend/.env` | `console` (dev: logs a masked number + code) or `geezsms` |
| `GEEZSMS_TOKEN` | `backend/.env` / secret manager | GeezSMS API token — never commit or log it |
| `GEEZSMS_SENDER` | `backend/.env` | Approved GeezSMS sender name (e.g. `OneCo`) |
| `GEEZSMS_SHORTCODE_ID` | `backend/.env` | Optional approved numeric shortcode (e.g. `1525`) |
| `CLIENT_QR_SECRET` | `backend/.env` | Signs the 2-minute client identity QR (falls back to `JWT_ACCESS_SECRET`) |
| `COIN_EXPIRY_CRON` | `backend/.env` | Expiry job schedule (default daily 03:00 Addis) |
| `FRAUD_EARN_VELOCITY_COUNT` / `..._WINDOW_MINUTES` / `FRAUD_HIGH_EARN_ETB` | `backend/.env` | Advisory fraud thresholds |
| `TEST_DATABASE_URL` | `backend/.env` | Dedicated DB for `test:int` — never the dev DB (tests truncate) |
| `FCM_SERVICE_ACCOUNT_JSON` / `GOOGLE_APPLICATION_CREDENTIALS` / `FCM_PROJECT_ID` | `backend/.env` | Push notifications; without any of them the console provider is used |
| `BACKUP_DIR` / `BACKUP_KEEP_DAYS` / `PG_DUMP` | environment | Backup folder (default `backups/`), retention (14 days), pg_dump path |
| `TZ` | `backend/.env` | `Africa/Addis_Ababa` |
| `SEED_PASSWORD` | seed command | Overrides the shared dev password for `npm run prisma:seed` (default `Dev12345!`) |

## Deploy the pilot (Docker + HTTPS)

`docker-compose.prod.yml` runs PostgreSQL, the API, the Next.js web app, Nginx,
and a Certbot renewer. The API image applies Prisma migrations on boot
(`backend/docker-entrypoint.sh`), and Nginx terminates TLS for both the web app
(`/`) and the API (`/api`, `/uploads`).

### 1. Server and DNS

- Linux host (2 vCPU / 4 GB RAM / 40 GB SSD is enough for the pilot) with
  Docker Engine + Compose.
- A DNS `A` record for the pilot domain (for example
  `pilot.historyhotel.et`) pointing at the host.
- Firewall open on 22, 80 and 443. PostgreSQL is **not** published to the host;
  only Compose services can reach it.

### 2. Environment file

```bash
cp .env.prod.example .env.prod
# then edit .env.prod
openssl rand -hex 32   # run once per secret: POSTGRES_PASSWORD, JWT_*, CLIENT_QR_SECRET
```

Set `DOMAIN`, strong passwords/secrets, and a real SMS provider before real
users sign in (`SMS_PROVIDER=console` only prints OTPs to the API log; use
`SMS_PROVIDER=geezsms` with `SMS_ENABLED=true` and the GeezSMS token/sender —
see "SMS (GeezSMS)").

### 3. First TLS certificate (once per host)

Nginx cannot start with an SSL block whose certificate does not exist yet, so
issue the first certificate with a temporary HTTP-only responder:

```bash
mkdir -p deploy/certbot/www deploy/certbot/conf

# Load DOMAIN from .env.prod (or export it by hand).
set -a; . ./.env.prod; set +a

docker run --rm -d --name loyalty-acme -p 80:80 \
  -e DOMAIN="$DOMAIN" \
  -v "$PWD/deploy/nginx/bootstrap.conf.template:/etc/nginx/templates/bootstrap.conf.template:ro" \
  -v "$PWD/deploy/certbot/www:/var/www/certbot" \
  nginx:1.27-alpine

docker run --rm \
  -v "$PWD/deploy/certbot/conf:/var/lib/letsencrypt" \
  -v "$PWD/deploy/certbot/www:/var/www/certbot" \
  certbot/certbot certonly --webroot -w /var/www/certbot \
  -d "$DOMAIN" --email ops@example.com --agree-tos --no-eff-email

docker stop loyalty-acme
```

### 4. Start the stack

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
docker compose -f docker-compose.prod.yml ps          # all services Up/healthy
curl -fsS "https://$DOMAIN/api/v1/health"            # {"status":"ok","db":"up"}
```

Open `https://$DOMAIN/en` (admin: `/en/admin/login`, owner: `/en/owner/login`).

### 5. Seed the pilot demo (fresh database only)

The seed script **wipes the tables it fills**, so run it only on an empty
database. Override the shared dev password for anything beyond a demo:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod exec backend \
  sh -c "SEED_PASSWORD='choose-a-strong-pilot-password' npx tsx prisma/seed.ts"
```

It creates the Super Admin (`admin@loyalty.et`), the History Hotel owner
(`owner@historyhotel.et`), 2 staff, 3 clients, services, a coin rule, an active
campaign, and demo transactions/notifications. Every seed user shares
`SEED_PASSWORD`: mobile users sign in with their phone number + that password,
owner and Super Admin with email + password.

### 6. Backups

PostgreSQL is only on the Compose network, so dump from inside the container:

```bash
mkdir -p backups
docker compose -f docker-compose.prod.yml --env-file .env.prod exec -T postgres \
  pg_dump -U loyalty -d loyalty -Fc > "backups/loyalty-$(date +%F).dump"
```

Schedule it daily (for example 02:00 in the host crontab), keep copies off the
machine, and **rehearse a restore** with `pg_restore` before launch. See
"Database backups" above for the local script.

### 7. Updates and routine operations

```bash
git pull
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
docker compose -f docker-compose.prod.yml logs -f backend web nginx
```

- Migrations run automatically when the API container starts.
- Certbot renews in the background. Nginx keeps the old certificate until you
  reload it after a renewal: `docker compose ... exec nginx nginx -s reload`.
- Uploaded service images live in the `uploads` volume; keep it in backups.
- Swagger is disabled in production (`NODE_ENV=production`).
- Follow [`docs/pilot-checklist.md`](./docs/pilot-checklist.md) for monitoring,
  Sentry and the weekly metrics.

### 8. Applying a schema migration on the VPS

Migrations are additive and the backend entrypoint runs `prisma migrate deploy`
on every start, but always back up first and verify. Run these **on the VPS,
inside `/opt/loyalty`** (shown for the operator — they are not executed here):

```bash
cd /opt/loyalty

# 1. Back up the database first (this is your restore point).
mkdir -p backups
docker compose -f docker-compose.prod.yml --env-file .env.prod exec -T postgres \
  pg_dump -U loyalty -d loyalty -Fc > "backups/pre-migration-$(date +%F-%H%M).dump"

# 2. Ship the new code and rebuild the backend image.
git pull
docker compose -f docker-compose.prod.yml --env-file .env.prod build backend

# 3. Apply the pending migrations explicitly and confirm they succeed.
docker compose -f docker-compose.prod.yml --env-file .env.prod \
  run --rm --entrypoint npx backend prisma migrate deploy

# 4. Recreate the backend so it serves the new schema.
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d backend

# 5. Confirm it is healthy and on the new schema.
docker compose -f docker-compose.prod.yml --env-file .env.prod ps
curl -fsS "https://$DOMAIN/api/v1/health"
```

- Do **not** run `docker system prune` or remove volumes; the database and the
  `uploads` volume must survive a deploy.
- The coin-rule earn-limits migration (`20261220100136_add_coin_limits`) only
  adds nullable columns — existing rows are never altered, so a rollback is just
  redeploying the previous image.
- A migration needs no nginx change. If you also touched web/proxy config, run
  `docker compose ... exec nginx nginx -t` before any `nginx -s reload`.

## Troubleshooting

- **`docker: command not found`** — install Docker Desktop, or point
  `DATABASE_URL` at an existing PostgreSQL 17/18 instance and skip `db:up`
  (the role still needs `CREATEDB` for Prisma's shadow database — see below).
- **Port 5432 already in use** — set `POSTGRES_PORT=5433` in the root `.env`
  and update `DATABASE_URL` in `backend/.env`.
- **`Cannot find module .../generated/prisma`** — run
  `npm run prisma:generate` (after any schema change).
- **`prisma migrate` asks for a name / hangs** — pass one:
  `npm run prisma:migrate -- --name init`.
- **Prisma error `P3014` (shadow database)** — `prisma migrate dev` needs a user
  that can create databases. The Docker user (`POSTGRES_USER`) is a superuser, so
  this only appears when pointing `DATABASE_URL` at an existing PostgreSQL:
  `ALTER ROLE loyalty CREATEDB;` (or set `shadowDatabaseUrl` in
  `backend/prisma.config.ts`).
- **Web root shows 404 or no locale** — `proxy.ts` redirects `/` to `/en`;
  make sure you are running the Next dev server from `web/`.
- **Amharic glyphs look wrong** — install a system font with Ethiopic support
  (e.g. Noto Sans Ethiopic). The UI uses the system font stack.
- **Flutter Oromo warnings** — Flutter has no Material translations for `om`;
  fallback delegates keep framework chrome in English while app strings are Oromo.

## Authentication

| Who | How | Endpoint |
| --- | --- |
| Client / Staff (mobile) | phone + password | `POST /api/v1/auth/login` |
| Owner / Super Admin (web) | email + password | `POST /api/v1/auth/login` |
| New client | full name + phone + 6-digit password | `POST /api/v1/auth/register` |
| Anyone | — | `POST /api/v1/auth/refresh`, `GET /api/v1/me` |

Send `Authorization: Bearer <accessToken>`; refresh tokens are rotated on every
`/auth/refresh`. Mobile sign-ups use a 6-digit password; owner/admin and staff
temporary passwords are longer (the login accepts 6–128 characters). The
legacy OTP endpoints (`/auth/otp/request`, `/auth/otp/verify`) still exist on
the API but the mobile app signs in with a password. Auth endpoints are rate
limited (login: 10/min, register: 5/min).

## Coin engine

| Who | Action | Endpoint |
| --- | --- |
| Client | Get a 2-minute identity QR token | `GET /api/v1/client/qr` |
| Client | Ask for a service, get a 5-minute PENDING code | `POST /api/v1/client/redemptions` |
| Staff | Award coins for an ETB amount | `POST /api/v1/staff/earn` |
| Staff | Turn a code into a real deduction | `POST /api/v1/staff/redemptions/confirm` |

EARN and REDEEM bodies take an `idempotencyKey` (a UUID per user action): retrying
the same request over a bad network returns the original result instead of moving
coins twice. A redemption code is single-use and expires after 5 minutes; coins
are only deducted when staff confirms.

## Management APIs

Everything is `/api/v1` + `Authorization: Bearer <token>`, JSON bodies, cursor
pagination (`?cursor=&limit=`) on every list.

| Who | Capabilities |
| --- | --- |
| Owner (`OWNER`) | `GET/PATCH /businesses/:id`; CRUD `/businesses/:id/coin-rules`, `/services` (+ `POST .../services/:id/image` multipart PNG/JPEG/WebP ≤5 MB), `/campaigns`; staff onboarding `GET/POST /businesses/:id/staff`, `PATCH .../staff/:staffId`, `POST .../staff/:staffId/reset-password`; `GET /customers` (filters incl. visit frequency), `GET /transactions?from=&to=&type=&staffId=&customerId=&format=csv`, `GET /reports?period=daily\|weekly\|monthly&format=csv`, `GET /businesses/:id/subscriptions` |
| Super Admin (`SUPER_ADMIN`) | `POST/GET /admin/businesses`, `POST /admin/businesses/:id/approve\|suspend`, `/admin/stats`, `/admin/customers`, `/admin/audit-logs`, subscriptions (`/admin/businesses/:id/subscriptions`, `PATCH /admin/subscriptions/:id`), `/admin/fraud-flags` + `PATCH /:id/resolve`, `POST /admin/notifications/broadcast` |
| Client (`CLIENT`) | `GET /client/businesses` (search/city), `POST /client/businesses/:id/join`, `GET /client/businesses/:id/services`, `/client/wallets`, `/client/redemptions`, `/client/transactions`, `/client/notifications`, `PATCH /client/profile` |

Joining a business creates the client's wallet (balance 0); balances are always
per business. Swagger lists every endpoint at `http://localhost:3001/docs`.

## Super Admin portal (web)

The Next.js app now includes the Super Admin portal at `/{locale}/admin`:

| Route | Page |
| --- | --- |
| `/admin/login` | email + password sign-in (Super Admin only) |
| `/admin` | dashboard: stat cards + coins issued vs redeemed chart |
| `/admin/businesses` | list/filter, register, approve/suspend, detail drawer |
| `/admin/customers` | search clients, detail drawer |
| `/admin/subscriptions` | assign/cancel plans per business |
| `/admin/fraud` | fraud flags, mark resolved with a note |
| `/admin/broadcast` | send notifications to all or one role |
| `/admin/reports` | daily/weekly/monthly report + CSV export |
| `/admin/audit-logs` | audit trail with filters, metadata drawer |
| `/admin/settings` | account, language, sign out, runtime info |

Sessions: the access token stays in memory; the refresh token is an httpOnly
cookie set by `app/api/auth/*` route handlers (never readable by JS). Protected
routes bootstrap from that cookie and require the `SUPER_ADMIN` role; the API
enforces the role again on every request.

The typed API client is generated from the live Swagger spec:

```bash
# with the API running on :3001
curl http://localhost:3001/docs-json -o web/openapi/loyalty-api.json
npm --prefix web run api:types    # openapi-typescript -> web/lib/api/schema.d.ts
```

`NEXT_PUBLIC_API_URL` (default `http://localhost:3001`) points the portal at the API.

## Business Owner portal (web)

The owner portal lives at `/{locale}/owner`:

| Route | Page |
| --- | --- |
| `/owner/login` | email + password sign-in (Owner only) |
| `/owner` | dashboard: customers, coins issued/redeemed, revenue influenced, chart, top services, recent transactions |
| `/owner/profile` | business profile (name, category, city, address, description, logo) |
| `/owner/coin-rules` | ETB per coin, base multiplier, expiry, daily limit + live example calculator |
| `/owner/services` | service catalog CRUD with image upload |
| `/owner/staff` | create staff, deactivate/reactivate, reset password |
| `/owner/customers` | customer list with filters (search, status, app status, language, SMS opt-out, balance range, join dates, visit frequency), detail drawer with per-customer transaction history, wallet activation, SMS opt-out, and an **Add customer** dialog that registers by **phone number only** |
| `/owner/transactions` | filters (type, date range) + CSV export |
| `/owner/campaigns` | multipliers with presets (double coins, birthday bonus), date range |
| `/owner/reports` | daily/weekly/monthly report + CSV export |
| `/owner/income-expense` | owner-only personal/business income & expense manager: accounts, filters, monthly summary, categories, chart, CSV export, private correction/deletion history |
| `/owner/subscription` | current plan and history |

An owner only ever sees their own businesses: the ids come from `/me`, and the
API re-checks ownership on every request (TenantGuard). Owners with several
businesses get a switcher in the top bar.

## Push notifications (FCM)

Full wiring guide (VPS commands, dart-defines, SMS fallback, readiness
checklist): [`docs/fcm.md`](docs/fcm.md).

The API stores one row per device in `device_tokens` and sends Firebase Cloud
Messaging pushes for: coins earned, redemption successful, coins about to
expire (daily job, warns 7 days ahead), a new active campaign, and Super Admin
broadcasts. Sending is best-effort: a push failure never breaks the underlying
action, and tokens FCM reports as unregistered are pruned from `device_tokens`.

Backend configuration (`backend/.env`), one of:

```bash
FCM_SERVICE_ACCOUNT_JSON='{"project_id":"…","client_email":"…","private_key":"…"}'
# or
GOOGLE_APPLICATION_CREDENTIALS=./secrets/fcm-service-account.json
FCM_PROJECT_ID=…   # workload identity / emulator only
```

Provider selection (`createPushProvider()`, in order): `FCM_SERVICE_ACCOUNT_JSON`
→ `GOOGLE_APPLICATION_CREDENTIALS` → `FCM_PROJECT_ID` → console provider
(which logs `[dev push] N message(s) not delivered`). Present-but-unusable
credentials (malformed JSON, missing `project_id`/`client_email`/`private_key`)
log an error and fall back to the console provider instead of failing every
send at runtime.

Android: every message carries
`android: { notification: { channelId: 'loyalty_updates' } }` (matches
`ANDROID_NOTIFICATION_CHANNEL_ID` in the backend and `PushService.channelId`
in the mobile app). The Android app (`MainActivity.kt`) creates/updates the
channel via a `loyalty/push` method channel with a localized name (en/am/om).

Mobile (Flutter): Firebase is initialized early in `main()` (only when the
FCM dart-defines are present) so a terminated-state tap can be read with
`getInitialMessage()`. All message states are handled:
- **foreground** → in-app banner (auto-dismisses after 6 s; tapping it opens
  `/notifications`),
- **background** → the system tray shows the message; tapping opens
  `/notifications` (`onMessageOpenedApp`),
- **terminated** → a cold-start launch message opens `/notifications`
  (`getInitialMessage`).

Registration happens after login (permission request for Android 13+, token
registration via `POST /api/v1/notifications/devices`, `onTokenRefresh`
re-registers while a session exists); logout unregisters the token. All
Firebase calls go through the `MessagingFacade` seam (see
`mobile/lib/features/push/messaging_facade.dart`), so the behavior is covered
by unit tests without Firebase.

Without credentials the console provider only logs the message count.

Mobile: register a device after login via `POST /api/v1/notifications/devices`
and remove it on logout (`DELETE`). The Flutter app registers automatically
when built with the Firebase dart-defines:

```bash
flutter run --dart-define=FCM_PROJECT_ID=… --dart-define=FCM_API_KEY=… \
  --dart-define=FCM_APP_ID=… --dart-define=FCM_SENDER_ID=…
```

Without them, push stays disabled and the app behaves exactly the same.

## SMS (GeezSMS)

SMS is delivered through [GeezSMS](https://api.geezsms.com/api/v1/sms/send)
when `SMS_ENABLED=true` and `SMS_PROVIDER=geezsms`:

```bash
SMS_ENABLED=true
SMS_PROVIDER=geezsms
GEEZSMS_TOKEN=…            # secret: env/secret manager only, never committed
GEEZSMS_SENDER=OneCo       # must be an approved sender name
GEEZSMS_SHORTCODE_ID=1525  # optional, only if approved for Ethio Telecom
```

The same `SmsService` powers two paths:

- **OTP sign-in** (`SmsProvider` bound to `GeezSmsProvider`) — the code message
  is chunked if needed.
- **Notification events** — every push (`coins earned`, `redemption successful`,
  expiry warning, new campaign, admin broadcast) is mirrored over SMS to the
  same recipients. Delivery is fire-and-forless and never fails the underlying
  action; users who are not `ACTIVE` or have no phone are skipped.

Phone handling: separators are stripped, a leading `+` is removed, a 10-digit
local number (`0912345678`) becomes `251912345678`, and anything that does not
end as `/^251\d{9}$/` or looks like a placeholder (`0900000000`, `09700000000`,
`251700000000`, `251970000000`, all-repeated digits) is rejected. Messages over
160 characters are split into 153-character chunks and sent sequentially.

Operations:

- Each attempt logs a **masked** phone, chunk number, HTTP status, a redacted
  request URL (token and message body are `***`) and the provider response. The
  token is never printed.
- If the gateway is disabled, the token/sender is missing, or tests are running
  (`NODE_ENV=test` / `VITEST`), sending is a safe no-op.
- `POST /api/v1/sms/test` (Super Admin bearer token) sends one test message:

  ```bash
  curl -X POST https://<domain>/api/v1/sms/test \
    -H "Authorization: Bearer <super-admin-access-token>" \
    -H "Content-Type: application/json" \
    -d '{"phone":"+251911000011","message":"WAFA SMS test"}'
  ```

  The response reports `status` (`sent` / `skipped` / `failed`), the number of
  `chunks`, and the provider error when it failed (a GeezSMS 422 means the phone
  format was rejected).
- GeezSMS only accepts requests from whitelisted IPs. A local development
  machine can receive `403 Unauthorized IP address`; verify delivery from the
  production host whose IP is whitelisted. Never change the GeezSMS IP whitelist
  yourself; ask the account owner if the provider reports an unauthorized IP.

## Privacy

- Consent (Terms + Privacy Policy) is required at registration and recorded in
  `users.consented_at` / `consent_version`; the mobile app shows the consent
  screen during onboarding.
- `POST /api/v1/me/delete { "confirmation": "DELETE" }` deletes an account:
  personal data is erased, sessions and device tokens are revoked, and the
  pseudonymous coin ledger is retained for accounting integrity (explained on
  the Coin Policy page). Password accounts must also send their password;
  business owners must transfer their business first.
- Policy pages (placeholder text): `/en/legal/terms`, `/en/legal/privacy`,
  `/en/legal/coin-policy` (also `am` / `om`).

## Database backups

```bash
npm run db:backup     # node scripts/backup-db.mjs
```

Writes a compressed custom-format dump to `backups/loyalty-<timestamp>.dump`
and prunes dumps older than `BACKUP_KEEP_DAYS` (default 14). It reads
`DATABASE_URL` from the environment or `backend/.env`; `PG_DUMP` can point at
the PostgreSQL bin folder on Windows.

Schedule it daily and keep copies off the machine:

```bash
# Linux (crontab -e), 02:00 every day
0 2 * * * cd /srv/loyalty && /usr/bin/node scripts/backup-db.mjs >> /var/log/loyalty-backup.log 2>&1
```

```powershell
# Windows Task Scheduler: daily 02:00
schtasks /Create /SC DAILY /ST 02:00 /TN "Loyalty DB backup" /TR "node C:\Users\Administrator\Desktop\Loyalty\scripts\backup-db.mjs"
```

Restore (destructive — into an empty or disposable database):

```bash
pg_restore --clean --if-exists --no-owner --dbname "$DATABASE_URL" backups/loyalty-<timestamp>.dump
```

Test a restore regularly; an untested backup is not a backup.

## Security

Hardening applied to the API: helmet security headers, HSTS + HTTPS redirect in
production, explicit CORS whitelist, global input validation, per-route rate
limits, OTP attempt limits and per-phone request caps, Argon2id password hashing,
hashed refresh tokens with rotation, pinned JWT algorithms, upload signature
checks, tenant guards on every business-scoped route, and no secrets or
sensitive values in logs. Swagger is disabled when `NODE_ENV=production`.

## Known limitations

- The Flutter app has not been run on a physical device in this environment, so
  the camera scanner, haptics, screen brightness and the offline sync queue are
  verified by unit tests and `flutter analyze` but not by a field run.
- The production Compose stack and Nginx TLS flow are documented and their YAML
  validates, but have not been executed here (no Docker on this machine).
- Amharic (`am`) and Afaan Oromoo (`om`) translations are drafts pending review
  by native speakers.
- SMS OTP uses the console provider until a real gateway is configured; push is
  optional and needs Firebase credentials.
- Staff invite links and customer-facing web pages are not built; owner fraud
  review happens in the Super Admin console.

## Domain rules (condensed)

The non-negotiable rules are in
[CLAUDE.md](./CLAUDE.md). The essentials:

1. **Coins are business-specific.** Coins can never move between businesses,
   and can never be converted to cash. Client-to-client transfers are only
   within one business and cost a 10% fee rounded up: the sender is debited
   `coins + fee`, the recipient receives `coins`, and the fee is a separate
   append-only `ADJUST` ledger row.
2. **Earning is server-computed.** Staff enters an ETB amount; the API computes
   `coins = floor(amount_etb / etb_per_coin * bonus_multiplier)`, capped by
   the business's daily limit when set.
3. **Redemption is a short-lived, single-use code** (TTL 5 minutes).
4. **The ledger (`transactions`) is append-only and is the source of truth.**
   `coin_wallets.balance` is a cache updated in the same transaction. Balance
   per `(customer_id, business_id)` = `SUM(transactions.coins)`.
5. **Every important action writes an audit log** (insert-only; survives
   deletion of the actor).
6. **Tenant isolation is mandatory** — every business-scoped query filters by
   `business_id`.
7. **Money and coins are exact**: ETB amounts are `numeric(12,2)` (never floats);
   coin amounts are integers (signed in `transactions.coins`: EARN > 0,
   REDEEM/EXPIRE < 0, ADJUST either).
8. **Languages from day one:** `en`, `am`, `om`. No hardcoded user-facing
   strings; add keys to all three locales in the same PR.

## Database

17 tables: `users`, `refresh_tokens`, `businesses`, `staff`, `coin_rules`,
`coin_wallets`, `services`, `transactions`, `redemptions`, `campaigns`,
`notifications`, `subscriptions`, `audit_logs`, `otp_codes`, `fraud_flags`,
`device_tokens`, `physical_cards`. After any schema change:

```bash
npm run prisma:migrate -- --name <name>
npm run prisma:generate
npm run prisma:seed
```

`backend/prisma/schema.prisma` documents the invariants in comments.

## Testing

| Suite | Command | Needs |
| --- | --- | --- |
| Unit (Vitest) | `npm test` | none (mocks) |
| API e2e (platform flows) | `npm --prefix backend run test:e2e` | `TEST_DATABASE_URL` |
| Integration (races, real DB) | `npm --prefix backend run test:int` | `TEST_DATABASE_URL` |
| Web | `npm --prefix web run build` (tsc) + `eslint` | — |
| Mobile | `cd mobile && flutter analyze && flutter test` | — |

Quality gates for every change: backend build + unit tests + oxlint; web
tsc + eslint; mobile `flutter analyze` + `flutter test`.

## Documentation

- [`docs/guides/`](./docs/guides/) — short per-role guides (Super Admin, owner,
  staff, client), each with an Afaan Oromoo summary.
- [`docs/android-release.md`](./docs/android-release.md) — signed APK/AAB and the
  Google Play checklist.
- [`docs/pilot-checklist.md`](./docs/pilot-checklist.md) — launch, monitoring,
  Sentry and weekly metrics.
- [`docs/fcm.md`](./docs/fcm.md) — push notifications wiring (VPS commands,
  dart-defines, SMS fallback, readiness checklist).
- [CLAUDE.md](./CLAUDE.md) — roles, non-negotiable rules (ledger, tenancy,
  redemption), stack, API/DB/frontend conventions, quality gates.
- [`backend/prisma/schema.prisma`](./backend/prisma/schema.prisma) — data model
  with invariants in comments.
