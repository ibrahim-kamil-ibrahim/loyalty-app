# CLAUDE.md — WAFA Platform

This file is the working agreement for anyone (human or AI) changing this repo.
Read it before writing code. If a change would violate a rule here, stop and ask.

---

## 1. What this is

A multi-business loyalty platform for Ethiopia. Businesses issue their own coins
(e.g. **"History Coins"**). Customers collect coins at a business and redeem them
for that business's own services.

**Coins are not money.** They are business-scoped loyalty points with strict
accounting rules.

Current status: **schema + auth + scaffolding.** Implemented: data model,
migration, seed, authentication/authorization (OTP + password, JWT/refresh,
role and tenant guards, rate limits). Not implemented yet: business approval,
earning, redemption, dashboards, campaigns, and fraud tooling.

---

## 2. Non-negotiable domain rules

1. **Coins are business-specific.**
   - Every ledger entry, balance, redemption, and service belongs to exactly one `businessId`.
   - Coins can never be transferred between businesses.
   - Coins can never be converted to cash or to another business's coins.
   - Client-to-client transfers are allowed only within the same business and
     cost a **10% transfer fee** rounded **up** (`ceil(coins * 10 / 100)`).
     The sender is debited `coins + fee`, the recipient receives `coins`, and
     the fee is recorded as its own append-only `ADJUST` ledger row
     (`<transferId>-fee`). `maxWalletBalance` checks the recipient's credited
     amount; the sender must cover the amount plus fee.
   - A customer's balance is a map of `{businessId: coins}`, never one global number.

2. **Earning is server-computed.**
   - Staff scans a client's identity QR, then enters an ETB amount.
   - The API computes coins from the business's active `CoinRule`:
     `coins = floor(amount_etb / etb_per_coin * bonus_multiplier)`, capped by
     `daily_limit_per_customer` per day when set (> 0).
   - 100 ETB = 1 coin is stored as `etb_per_coin = 100.00` (`numeric(12,2)`).
   - Never accept a client-supplied coin amount for earning.

3. **Redemption is a short-lived, single-use code.**
   - The client selects one of the business's active `Service` rows.
   - The API creates a `Redemption` (`PENDING`) with a random high-entropy code.
     TTL is **5 minutes**.
   - The staff app scans/enters the code; the API atomically checks
     `status = PENDING AND expiresAt > now()`, deducts coins via a ledger entry,
     and sets `USED` in the **same transaction**.
   - Expired codes become `EXPIRED`; an abandoned code can be `CANCELLED`.
   - A code is single-use. Replays must fail, never double-deduct.
   - ⚠️ **Open deviation:** `redemptions.code` is stored **raw** (unique column)
     because the schema was specified that way. Confirm before launch whether we
     hash it like OTPs and QR tokens; hashing needs a lookup-by-hash index.

4. **The ledger is append-only and is the source of truth.**
   - Ledger table = `transactions`. Balance for a `(customer_id, business_id)`
     pair = `SUM(transactions.coins)`.
   - `coin_wallets.balance` is a **cache** written in the same DB transaction as
     the `transactions` insert. It is never authoritative and can be rebuilt with
     the `SUM` query above (there is a check for this in the seed).
   - Never `UPDATE` or `DELETE` a `transactions` row. Corrections are new `ADJUST`
     entries (Super Admin only).
   - Never let a balance go negative. Enforce inside a transaction with an
     appropriate lock / serializable isolation.

5. **Every important action writes an audit log.**
   - Examples: business approved/suspended, coin rule changed, service created,
     staff invited, coins awarded, redemption attempted/used/failed, login,
     role change, refund/adjustment.
   - Audit rows are insert-only and must survive deletion of the actor/business
     (hence `actor_id` and `entity_id` are plain strings, not foreign keys).
   - Columns: `actor_id`, `action`, `entity`, `entity_id`, `metadata` (JSON) —
     put `before`/`after`, IP, user agent, and `requestId` inside `metadata`.

6. **Tenant isolation is mandatory.**
   - Staff can act only for the single business on their `staff` row
     (`staff.user_id` is unique — one business per staff user).
   - Owners can act only on businesses where `owner_id = user.id`.
   - Clients can see only their own wallets, transactions, and redemptions.
   - Every business-scoped query must include `business_id`. Do not rely on the
     UI to hide data — enforce it in the service/guard layer and in the query.

7. **Money and coin units.**
   - ETB amounts are `numeric(12,2)` (`amount_etb`, `etb_per_coin`) — exact
     decimals in Birr, never floats. (Earlier draft used integer santim; the
     schema now follows the `numeric` spec.)
   - Coin amounts are **integers**. No fractional coins. In `transactions.coins`
     they are **signed**: `EARN > 0`, `REDEEM`/`EXPIRE < 0`, `ADJUST` either.
   - Timestamps are stored/transported as UTC ISO-8601; humans see
     `Africa/Addis_Ababa` (UTC+3, no DST).

8. **Languages from day one.**
   - Supported locales: `en` (English), `am` (Amharic), `om` (Afaan Oromoo).
   - No hardcoded user-facing strings. Add keys to all three locales in the same PR.
   - API errors return stable machine-readable codes; clients localize messages.
   - Existing translations are **drafts** and need native-speaker review before launch.

> **Owner income/expense manager (separate from coins):** OWNER-only PERSONAL
> (one per owner) and BUSINESS (one per business) accounts live in
> `income_expense_accounts` / `income_expense_entries` /
> `income_expense_entry_history`. They never write `transactions` or
> `coin_wallets`. Entries are manual only, use `numeric(12,2)` positive ETB and
> Addis calendar dates; corrections/deletions are appended to the private
> history table and never exposed in admin audit views. USER/STAFF/CLIENT/
> SUPER_ADMIN are rejected on the server. Personal data is removed on account
> deletion; business data follows the business.

---

## 3. Roles

| Role | Surface | Can | Cannot |
| --- | --- | --- | --- |
| `SUPER_ADMIN` | Web | Approve/reject/suspend businesses, view global reports, inspect audit/fraud data, adjust coins with audit trail | Award coins as staff, redeem, edit a business's ledger |
| `OWNER` | Web | Manage business profile, coin rule, services, staff invites, campaigns, reports for their own business(es) | Touch ledger entries, see other businesses, approve businesses |
| `STAFF` | Mobile (staff mode) | Scan client QR, award coins, verify/redeem codes — for their one business only | See dashboards/settings/reports, change coin rules, act for another business |
| `CLIENT` | Mobile (client mode) | Join businesses, view per-business balances/history, generate redemption codes, see profile | Award coins, verify codes, view other clients' data |

MVP simplification: a `User` has exactly **one** `Role`. Staff link to a business
through the `staff` table (unique on `user_id`, so one business per staff user).
Owners may own multiple businesses. If multi-role users become a
requirement, that needs a join-table migration and an explicit design discussion.

Role selection on mobile happens **after authentication**, based on the token's
role. One Flutter app, two shells (`client`, `staff`) — staff never sees dashboard
routes.

---

## 4. Repository layout

```
/
├── CLAUDE.md                # this file — rules and conventions
├── README.md                # setup and run instructions
├── docker-compose.yml       # PostgreSQL 17 for local development
├── package.json             # root scripts (no npm workspaces; each app owns deps)
├── backend/                 # NestJS 12 REST API (ESM, Prisma 7, PostgreSQL)
│   ├── prisma/schema.prisma # data model + invariants
│   ├── prisma/seed.ts       # dev seed: admin, History Hotel, staff, clients
│   ├── prisma.config.ts     # Prisma CLI config (reads DATABASE_URL)
│   ├── src/
│   │   ├── main.ts          # bootstrap, /api/v1 prefix, Swagger at /docs
│   │   ├── app.module.ts    # global guards: throttler, JWT, roles, tenant
│   │   ├── auth/            # OTP + password login, JWT/refresh, DTOs, SMS seam
│   │   ├── push/            # FCM device tokens + provider seam
│   │   ├── privacy/         # consent + account deletion (anonymization)
│   │   ├── staff-shift/     # staff shell reads (today's shift, redemption lookup)
│   │   ├── audit/           # AuditService.record (one writer, fire-and-forget)
│   │   ├── tenancy/         # TenancyService: who may act for a business
│   │   ├── common/          # guards, @Public/@Roles, apiError envelope
│   │   ├── health/          # health endpoint
│   │   ├── prisma/          # PrismaService (pg driver adapter), global module
│   │   └── generated/prisma # generated client — git-ignored
│   └── test/                # e2e tests (Vitest + Supertest)
├── web/                     # Next.js 16 App Router + Tailwind 4 (owner & super admin)
│   ├── app/[locale]/        # locale-prefixed routes: /en /am /om
│   ├── components/
│   ├── i18n/                # next-intl routing/navigation/request config
│   ├── messages/            # en.json, am.json, om.json
│   └── proxy.ts             # next-intl locale middleware (Next 16 name)
└── mobile/                  # Flutter 3.47 single app, client + staff modes
    ├── lib/features/        # feature-first (auth, home, wallet, staff, ...)
    ├── lib/core/            # cross-cutting: localization, network, theme
    ├── lib/l10n/*.arb       # en/am/om ARB files
    └── test/
```

Backend modules should mirror domains: `auth`, `users`, `businesses`,
`coin-rules`, `services`, `wallets`, `transactions`, `redemptions`, `staff`,
`campaigns`, `reports`, `audit`, `admin`. Create folders only when implementing
that domain.

### Database tables (16)

`users`, `refresh_tokens`, `businesses`, `staff`, `coin_rules`, `coin_wallets`,
`services`, `transactions`, `redemptions`, `campaigns`, `notifications`,
`subscriptions`, `audit_logs`, `otp_codes`, `fraud_flags`, `device_tokens` —
snake_case in the DB (Prisma `@map`/`@@map`), enums for every status/type. Run
`npm run prisma:migrate -- --name <name>` after schema
changes, then `npm run prisma:generate`, then `npm run prisma:seed` to (re)load
dev data. Seed wipes the tables it fills, so it is safe to re-run.

---

## 5. Stack and tooling

| Layer | Choice |
| --- | --- |
| API | NestJS 12 (ESM, TypeScript 6), Vitest, oxlint, Prettier |
| ORM | Prisma 7 (`prisma-client` generator, `@prisma/adapter-pg`; no Rust engine) |
| DB | PostgreSQL 17 via Docker |
| Auth | JWT access (~15 min) + rotating opaque refresh tokens (hashed in `refresh_tokens`), Argon2id passwords, phone OTP via a swappable `SmsProvider` |
| Docs | Swagger/OpenAPI at `http://localhost:3001/docs` |
| Web | Next.js 16 App Router, React 19, Tailwind CSS 4, next-intl 4 |
| Mobile | Flutter 3.47 / Dart 3.13, Material 3, gen-l10n |
| i18n | `en`, `am`, `om` everywhere |

Mobile libraries installed: `flutter_riverpod` (state), `go_router` (navigation),
`dio` (HTTP), `flutter_secure_storage` (tokens), `shared_preferences` (locale and
offline caches), `qr_flutter` (QR display), `screen_brightness` (QR screen boost),
`mobile_scanner` (camera scanning) and `connectivity_plus` (offline queue).

Backend is ESM: relative imports use `.js` extensions (`./app.module.js`).
Do not switch to CommonJS casually.

---

## 6. Local development

```bash
npm run setup          # installs root + backend + web dependencies
cp .env.example .env   # optional docker-compose overrides
cp backend/.env.example backend/.env
npm run db:up          # PostgreSQL on localhost:5432
npm run prisma:generate
npm run prisma:migrate -- --name init
npm run dev            # API :3001, web :3000
```

Mobile:

```bash
cd mobile
flutter pub get
flutter gen-l10n
flutter run
```

Commands:

| Task | Command |
| --- | --- |
| API dev | `npm run dev:api` or `npm --prefix backend run start:dev` |
| Web dev | `npm run dev:web` |
| Build both | `npm run build` |
| Lint | `npm run lint` |
| API unit / e2e | `npm --prefix backend test` / `npm --prefix backend run test:e2e` |
| API integration (needs test DB) | `npm --prefix backend run test:int` |
| Prisma studio | `npm run prisma:studio` |
| DB reset (destroys data) | `npm run db:reset` |
| Flutter checks | `cd mobile && flutter analyze && flutter test` |

Never commit `.env`, secrets, generated Prisma client, `.next`, `build`, or
generated localization files.

---

## 7. Backend conventions

### Structure

- One Nest module per domain, folder-per-domain under `src/`.
- Controllers: HTTP only — validate, call a service, return. No Prisma calls.
- Services: business rules and transactions. Public methods have explicit return types.
- DTOs: classes with `class-validator` decorators, `@ApiProperty`, `Input`/`Query`/
  `Response` suffixes. Never expose Prisma models directly; map to response DTOs.
- Global `ValidationPipe` has `whitelist` + `forbidNonWhitelisted` + `transform`.

### API

- Base path `/api/v1`; Swagger UI at `/docs`.
- Plural resource nouns; actions as sub-resources. Implemented and planned core routes:

```
# auth (implemented)
POST   /auth/register              # phone -> CLIENT account (role forced)
POST   /auth/otp/request           # send a 6-digit code, rate limited
POST   /auth/otp/verify            # code -> token pair, single use
POST   /auth/login                 # email + password, OWNER/SUPER_ADMIN only
POST   /auth/refresh               # rotates the refresh token
GET    /me                         # profile + owned businesses + staff business

# coin engine (implemented)
GET    /client/qr                  # 2-minute signed identity QR token
POST   /client/redemptions         # { serviceId, idempotencyKey } -> PENDING 5-min code
POST   /staff/earn                 # { clientToken, amountEtb, idempotencyKey }
POST   /staff/redemptions/confirm   # { code, idempotencyKey? } -> atomic redeem

# owner (business-scoped; OWNER only, tenant-checked in guard AND service)
GET/PATCH              /businesses/:businessId
GET/POST/PATCH/DELETE   /businesses/:businessId/coin-rules[/:ruleId]
GET/POST/PATCH/DELETE   /businesses/:businessId/services[/:serviceId]
POST                   /businesses/:businessId/services/:serviceId/image   # multipart
GET/POST/PATCH/DELETE   /businesses/:businessId/campaigns[/:campaignId]
GET/POST               /businesses/:businessId/staff        # create returns temp password once
PATCH                  /businesses/:businessId/staff/:staffId             # ACTIVE/SUSPENDED
POST                   /businesses/:businessId/staff/:staffId/reset-password
GET                    /businesses/:businessId/subscriptions
GET                    /businesses/:businessId/customers
GET                    /businesses/:businessId/transactions # date/type/staff/customer; format=csv
GET                    /businesses/:businessId/reports      # daily|weekly|monthly, format=csv

# super admin
POST/GET   /admin/businesses
POST       /admin/businesses/:businessId/approve | /suspend
GET        /admin/stats | /admin/customers | /admin/audit-logs
GET/POST   /admin/businesses/:businessId/subscriptions
PATCH      /admin/subscriptions/:subscriptionId
GET/PATCH  /admin/fraud-flags | /admin/fraud-flags/:flagId/resolve
POST       /admin/notifications/broadcast

# client (own data only, user id from the token)
GET        /client/businesses                 # ACTIVE only, search/city filter
POST       /client/businesses/:businessId/join
GET        /client/businesses/:businessId/services
GET        /client/wallets | /client/redemptions | /client/transactions | /client/notifications
PATCH      /client/profile                   # language / email
```

- HTTP semantics: 201 create, 204 delete, 400 validation, 401 unauthenticated,
  403 forbidden/tenant violation, 404 not found, 409 conflict/idempotency/replay,
  422 domain rule failure, 429 rate limited.
- Error body (stable `code` for i18n):

```json
{
  "statusCode": 409,
  "error": "Conflict",
  "code": "REDEMPTION_ALREADY_USED",
  "message": "This redemption code has already been used.",
  "requestId": "..."
}
```

- Lists are cursor-paginated: `?cursor=<opaque>&limit=20` →
  `{ "data": [...], "nextCursor": "..." | null }`. The cursor encodes
  `(createdAt, id)` so ordering by newest first resumes exactly.
- Service image uploads are stored under `backend/uploads/` (git-ignored) and
  served at `/uploads/<file>`; only PNG/JPEG/WebP up to 5 MB.
- All endpoints documented with Swagger decorators. Update Swagger in the same PR.

### Security and auth

- Token model (implemented): access JWT ~15 min (`JWT_ACCESS_SECRET`,
  `JWT_ACCESS_TTL`) + refresh token = opaque 256-bit random string, stored only
  as a SHA-256 hash in `refresh_tokens` (`JWT_REFRESH_TTL`, default 30 days).
  Refresh **rotates**: the presented row is revoked, a new pair issued; replaying
  a revoked token returns 401 `INVALID_REFRESH_TOKEN`.
- `@Public()` opts a route out of the global `JwtAuthGuard`; everything else is
  authenticated by default. `@Roles(...)` restricts by role (`RolesGuard`).
- Passwords: Argon2id (`@node-rs/argon2`). `/auth/login` accepts `phone` or
  `email` plus a password (6–128 chars) for every role: mobile clients/staff use
  the phone, web owners/admins the email. Mobile sign-up (`/auth/register`)
  requires a full name and a 6-digit password; the password is hashed, never
  stored or returned in plain text.
- OTP (legacy, still on the API but no longer used by the mobile app): 6 digits,
  TTL `OTP_TTL_SECONDS` (default 300 s), stored as SHA-256 in
  `otp_codes`, single-use via a conditional update (replay → 422 `OTP_INVALID`).
  SMS goes through the `SmsProvider` interface: `SMS_PROVIDER=console` prints a
  masked phone number plus the code in development only; `SMS_PROVIDER=geezsms`
  sends through `SmsService` (GET `https://api.geezsms.com/api/v1/sms/send`,
  `GEEZSMS_TOKEN`/`GEEZSMS_SENDER`/`GEEZSMS_SHORTCODE_ID`, `SMS_ENABLED=true`).
  Messages over 160 chars become 153-char chunks; numbers are normalized to
  `251XXXXXXXXX` and dummy placeholders rejected. The token is never logged and
  request URLs are logged with the token and message body masked. Sending is a
  safe no-op when disabled and under test runners; failures never fail OTP or a
  coin action. Never print codes or the token in production.
- Notification events (`coins earned`, redemption, expiry warning, campaign,
  broadcast) are mirrored over SMS by `PushService` when the gateway is enabled;
  users without a device token still receive the SMS.
- OTP brute-force protection: a code dies after `MAX_OTP_ATTEMPTS` (5) wrong
  guesses, and a phone can request at most 5 codes per 10 minutes (silently
  ignored) on top of per-IP throttling.
- Transport and headers: helmet on every response (HSTS in production, nosniff,
  frameguard, referrer policy), HTTPS redirect behind a trusted proxy when
  `NODE_ENV=production`, explicit CORS origin whitelist (never `*` with
  credentials), and Swagger is only mounted outside production.
- JWT algorithms are pinned to HS256; uploaded images are checked by file
  signature (magic bytes), not just the client-declared MIME type.
- Push notifications: device tokens in `device_tokens`; FCM behind the
  `PushProvider` seam (console fallback). Push bodies never include PII.
- Privacy: consent is recorded at registration (`consented_at`,
  `consent_version`); `POST /me/delete` anonymizes the user row, revokes
  sessions/devices and keeps the pseudonymous ledger intact.
- Rate limits (per IP, 60 s window): default 100; `otp/request` 5,
  `otp/verify` 10, `login` 10, `register` 5, `refresh` 30. 429 returns
  `code: RATE_LIMITED`.
- Authorization: role guard **and** tenant guard. Every request carrying a
  `businessId` (params, body or query) is checked by `TenantGuard` →
  `TenancyService.assertBusinessAccess`; services call the same method before
  scoping any query by `business_id`, so a missing guard cannot widen access.
- Never log passwords, tokens, QR codes, or full phone numbers (mask them).
- Redemption and client-identity QR tokens are random, hashed at rest, short-lived.
  Client identity QR: server-signed, rotates (~60 s), identifies the client only —
  never embeds balances.
- Idempotency: earnings require an `idempotencyKey`; duplicate keys return the
  original result (200) instead of awarding twice. Redemption codes are inherently
  single-use via conditional update.
- Never trust client-computed coins, prices, balances, roles, or business IDs.

### Coin engine (`src/coin-engine`)

- **Earn** runs in a `Serializable` transaction with up to 3 retries on `P2034`:
  coin rule → best active MULTIPLIER campaign (else `bonus_multiplier`) → exact
  integer math (`coin-math.ts`) → daily-limit cap → wallet increment → ledger row
  → audit row. Never accept coins from the client, only `amountEtb`.
- **Redeem request** creates a PENDING code with a price snapshot. It does **not**
  hold coins (no hold/release ledger semantics; abandoned codes would strand
  them). **Confirm** is the only place coins move: conditional claim of the code
  (`PENDING AND expiresAt > now`), conditional wallet debit (`balance >= price`),
  conditional stock decrement, REDEEM row and audit, all in one transaction.
- Wallet cache changes are always `updateMany`/`upsert` with a `balance >= ...`
  condition or an atomic `increment`/`decrement`; never read-then-write.
- Idempotency: `(business_id, idempotency_key)` unique on `transactions` and
  `redemptions`; replays return the original result (200) instead of moving coins.
- Fraud flags (`fraud_flags`) are advisory and written after commit; they never
  block or fail an earn.
- Coin expiry replays each wallet FIFO (`coin-lots.ts`) and is idempotent because
  EXPIRE rows consume the lots they expired.
- EARN accepts a client QR token up to 24 h after it expired
  (`EARN_QR_GRACE_SECONDS`) so offline-queued earns can sync later; the token is
  still server-signed and staff-authenticated. Redemption stays strict.

### Database

- Prisma only through `PrismaService`; never instantiate `PrismaClient` elsewhere.
- Multi-step money operations use `prisma.$transaction` and enforce balances inside it.
  For rewards: lock/derive balance, compute, insert ledger entry, update redemption.
- Keep migrations in `prisma/migrations` and commit them.
- Schema changes that affect money, ledger, roles, or tenancy require an explicit
  discussion — do not silently rewrite history.

### Audit helper

Create one `AuditService.record(...)` and use it from services (not controllers)
so every mutation path is covered. It must never throw into the business flow
(fire-and-forget with error logging) unless the audit write is a compliance
requirement for that action — for coin movements, treat audit as part of the
transaction.

### Tests

- Vitest unit tests next to code (`*.spec.ts`), e2e in `backend/test/`.
- Every ledger/redemption rule needs a test: rounding, cap, min spend, insufficient
  balance, expired code, replay, wrong business, tenant isolation.
- Race conditions run against a dedicated real database: `*.int.spec.ts` with
  `npm --prefix backend run test:int` and `TEST_DATABASE_URL` (never the dev DB —
  the specs truncate tables). Unit specs (`*.spec.ts`) never touch a database.

---

## 8. Web conventions (Next.js)

- App Router; **server components by default**. Add `'use client'` only for
  interactivity, and keep it at leaf components.
- All pages live under `app/[locale]/`. Use `Link`, `useRouter`, `usePathname`
  from `@/i18n/navigation`, never raw `next/link`, for internal links.
- Every page calls `setRequestLocale(locale)` for static rendering.
- Strings: `next-intl`; add keys to `messages/{en,am,om}.json` together.
  Use ICU plurals for counts. Format numbers/dates with `next-intl` formatters.
- Tailwind 4 tokens live in `app/globals.css` (`--brand`, `--accent`, ...). Use
  semantic classes; avoid ad-hoc hex values in components.
- Next 16 regenerates `web/AGENTS.md` on `next dev`. It is git-ignored:
  **CLAUDE.md wins** on any conflict.
- Roles: Super Admin and Owner share the web app in separate sections (the
  Super Admin portal is `app/[locale]/admin`; the owner dashboard is next).
  Never rely on hidden UI: the API enforces role and tenancy on every request.
- The Super Admin portal lives under `app/[locale]/admin/`: `login/` is public,
  `(portal)/` is the protected shell (sidebar + topbar). The Business Owner portal
  mirrors it under `app/[locale]/owner/` (same components, owner-scoped API).
  Both are client-driven by design (bearer tokens live in the browser): the access
  token is in memory, the refresh token in an httpOnly cookie set by
  `app/api/auth/*` route handlers, and the API re-checks the role on every request.
- API types are generated from the Swagger snapshot, not hand-written:
  `npm --prefix web run api:types` (openapi-typescript → `lib/api/schema.d.ts`);
  `lib/api/client.ts` wraps it with openapi-fetch + auth/refresh.
- Reusable admin UI lives in `components/admin/` (DataTable, StatCard,
  ConfirmDialog, Drawer, charts, badges, form controls).
- Token storage (when auth lands): access token in memory; refresh token in an
  httpOnly cookie. **Never** put long-lived tokens in `localStorage`.
- Planned: `react-hook-form` + `zod` for forms, TanStack Query only if client-side
  caching is genuinely needed.

---

## 9. Mobile conventions (Flutter)

- Feature-first: `lib/features/<feature>/{data,domain,application,presentation}`
  (`application` holds Riverpod controllers); shared code in `lib/core/`
  (`network`, `router`, `session`, `storage`, `theme`, `widgets`, `models`).
- One app, role-based shell after login: `client` shell and `staff` shell. Staff
  UI must not contain dashboard/settings routes. The role comes from `/me`.
- State/navigation/network: Riverpod, go_router, dio (installed). Do not add an
  alternative stack without discussion. Tokens live in `flutter_secure_storage`
  via `SessionManager`; the access token is also held in memory.
- The client QR refreshes every 90 s (`AppEnv.qrRefreshSeconds`) because the
  signed token is valid for 120 s, and the QR screen boosts display brightness.
- Wallet balances are cached in shared prefs and shown with an offline banner
  when the network is down (never trust the cache for spending decisions).
- Staff mode (`/staff` routes): offline EARNs are queued in shared prefs with
  their idempotency key and retried automatically on reconnect (the home screen
  listens to connectivity). Redemptions require internet by design: the confirm
  endpoint deducts the coins atomically, so a queued redeem could double-spend.
  Cashier flows use big targets, haptics and system sounds.
- Coins and money are computed by the API. The app displays values and never
  performs loyalty math.
- Tokens in `flutter_secure_storage`; never in shared preferences or logs.
- Localization: ARB files in `lib/l10n`, run `flutter gen-l10n` after edits, and
  add `en`/`am`/`om` keys together. Use `AppLocalizations.of(context)`.
  Flutter has no Material translations for `om`, so fallback delegates in
  `lib/core/localization/fallback_localizations.dart` keep framework chrome in
  English while app strings stay Oromo.
- API base URL is configured per environment (Android emulator reaches the host
  via `10.0.2.2`, iOS simulator via `localhost`).

---

## 10. i18n rules

- Locale codes: `en`, `am`, `om`. Never use `am-ET`/`om-ET` as message keys.
- Message keys: `namespace.camelCase` (e.g. `auth.signIn`, `wallet.empty`).
- Never concatenate translated fragments; use ICU placeholders/plurals.
- Phone numbers: display Ethiopian local format `09xx xxx xxx`; store E.164 `+2519xxxxxxxx`.
- Currency: display `ETB 1,250.00` or `ETB 1,250` per design; all API values are santim.
- Dates/times: display in `Africa/Addis_Ababa`; never assume the device timezone.
- Draft translations must be reviewed by native speakers before release. Keep
  product nouns consistent per language.

---

## 11. Quality gates (definition of done)

A change is done only when:

- `npm --prefix backend run build && npm --prefix backend test` pass.
- `npm run lint` passes (or the touched app's lint command passes).
- Web: `npm --prefix web run build` passes.
- Mobile (if touched): `flutter analyze && flutter test` pass.
- New API endpoints have DTO validation, Swagger docs, auth/tenant guards, audit log.
- Money/ledger changes have tests covering failure and replay paths.
- UI strings exist in **all three** locales.
- No secrets, generated files, or debug leftovers are committed.
- README/CLAUDE.md updated if commands, structure, or conventions changed.

---

## 12. Working agreements

- Build in small, runnable slices. Do not scaffold future features speculatively.
- Never weaken an invariant to make a test pass.
- Prefer explicit, boring code over clever abstractions.
- When requirements are ambiguous (coin rounding, campaign stacking, refunds,
  owner multi-business, staff permissions), ask before choosing.
- Keep the ledger and audit trail boring, auditable, and reversible only by
  compensating entries.

### Roadmap (in order)

1. ✅ Auth: phone + OTP (client/staff), email + password (owner/admin), JWT +
   rotating refresh, `@Roles` + tenant guards, rate limits, audit on login.
2. ✅ Super Admin business approval + audit log foundation.
3. ✅ Business profile, coin rule, service catalog (incl. image upload).
4. ✅ Staff onboarding (owner-created accounts) and single-business binding.
5. ✅ Client join + wallet + ledger reads.
6. ✅ Earn flow (QR scan → amount → ledger) — `src/coin-engine`.
7. ✅ Redeem flow (5-minute single-use code → atomic deduction) — `src/coin-engine`.
8. ✅ Owner reports (daily/weekly/monthly + CSV), campaigns CRUD, fraud flags,
   subscriptions, broadcast notifications, Super Admin + Business Owner web portals.
9. Native-speaker translation review; launch hardening.
