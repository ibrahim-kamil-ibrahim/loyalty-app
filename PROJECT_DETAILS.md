# WAFA Platform — Complete Project Details

> Multi-business loyalty platform for Ethiopia. Each business issues its own coins (for example **History Coins**); customers collect coins at a business and redeem them for that business's services. Coins are **not cash** and **cannot move between businesses** (except client-to-client transfers *within* the same business).
>
> This document describes the repository as it currently exists (source code, schema, migrations, web/mobile apps, scripts, Docker and CI). Some older docs in `docs/` may lag behind the latest code (for example, customers are now OTP-only, and physical cards, transfers, Somali locale and translations management have been added).

---

## 1. At a glance

| Item | Detail |
| --- | --- |
| Project name | WAFA Platform (formerly Loyalty Coin Platform) |
| Repository root | `C:\Users\Administrator\Desktop\Loyalty` |
| Components | NestJS REST API (`backend/`), Next.js web console (`web/`), Flutter mobile app (`mobile/`) |
| Database | PostgreSQL 17, accessed through Prisma 7 |
| API base path | `/api/v1` (local: `http://localhost:3001/api/v1`) |
| Swagger UI | `http://localhost:3001/docs` (development only; disabled when `NODE_ENV=production`) |
| Web app | `http://localhost:3000` → redirects to `/en` (also `/am`, `/om`, `/so`) |
| Mobile app | Single Flutter binary with **client** and **staff** shells, selected after login from the user's role |
| Locales | `en` (English), `am` (Amharic), `om` (Afaan Oromoo), `so` (Somali) |
| Timezone | Stored/transported as UTC; displayed/calculated in `Africa/Addis_Ababa` (UTC+3, no DST) |
| Status | Pilot-ready; History Hotel pilot covers the owner → staff → client → reports loop |
| API source size | ~195 TypeScript files, ~668 KB (excluding generated Prisma client) |
| Mobile source size | ~88 Dart files, ~641 KB |

### Repository top level

```
Loyalty/
├── backend/                  NestJS 12 + Prisma 7 + PostgreSQL API
├── web/                      Next.js 16 App Router + Tailwind 4 consoles
├── mobile/                   Flutter 3.47 app (client + staff modes)
├── docs/                     role guides, runbooks, checklists, plans
├── deploy/nginx/             HTTP bootstrap + HTTPS reverse-proxy templates
├── scripts/                  backup, deploy, prune helpers
├── backups/                  local PostgreSQL dumps
├── .github/workflows/ci.yml  CI pipeline (API, web, mobile)
├── docker-compose.yml        local PostgreSQL 17
├── docker-compose.prod.yml   PostgreSQL + API + web + Nginx + Certbot
├── CLAUDE.md                 working agreement: domain rules + conventions
├── README.md                 setup, architecture, API summary, deployment
├── DEPLOY_COMMANDS.md        deployment command reference
├── .env.example / .env.prod.example
└── package.json              root orchestration scripts (no npm workspaces)
```

---

## 2. What the platform does

### Core loyalty loop

1. A client joins a business in the mobile app → a `coin_wallets` row is created with balance 0 (plus optional join bonus).
2. A staff member identifies the client — by scanning the client's 2-minute signed identity QR, by phone number, by Customer ID (`HH-AA001`-style code) or by physical card QR.
3. Staff enters the ETB amount spent. The API computes coins **server-side**:
   `coins = floor(amount_etb / etb_per_coin * bonus_multiplier)` with min-purchase, per-transaction cap, wallet cap, daily limit and redeem activation threshold enforced.
4. An append-only `EARN` ledger row is written and the cached wallet balance is incremented in the same serializable transaction.
5. The client selects a service → API issues a single-use **PENDING** redemption code valid **5 minutes** with a price snapshot (coins are not held).
6. Staff confirms the code (or uses phone-OTP redemption for app-less customers). The API atomically claims the code, conditionally debits the wallet, decrements stock (if limited), appends a `REDEEM` ledger row and an audit row.
7. Reports, CSV exports, expiry jobs and dashboards read from the ledger.
8. Corrections are new `ADJUST` entries (Super Admin) — the ledger is never updated or deleted.

### Additional features implemented

- **Physical prepaid cards**: Super Admin generates card batches per business (`LC-XXXX-XXXX` code + `LCARD:` QR token), with configurable `etbPerCoin` / `bonusMultiplier` and front/back design images; owners assign cards to customers by phone (auto-creates unclaimed customer if needed, loads coins, activates wallet immediately, sends SMS).
- **Editable card amount**: editing the loaded ETB amount appends one `ADJUST` ledger row for the difference; decreases cannot overdraw.
- **Client-to-client coin transfer** inside one business by recipient phone: two balanced `ADJUST` rows plus a separate `-fee` `ADJUST` row for the 10% fee rounded up (`ceil(coins * 10 / 100)`); sender pays `coins + fee`, recipient gets `coins`; serializable, enforces activation threshold and `maxWalletBalance` on the recipient credit; blocked across businesses.
- **Phone-only / unclaimed customers**: staff/owners can register a customer by phone only (and staff earns auto-create unclaimed customers up to a configurable daily staff cap); customers can later sign in by phone + OTP and "claim" the account with existing coins.
- **OTP-only customer sign-in** (clients have no password by default) plus phone + OTP for staff; password login remains for owner/admin/staff accounts and legacy/registered users.
- **Redeem-by-phone OTP** for app-less customers: staff requests a service for a phone/Customer ID, customer receives a 6-digit `REDEEM` OTP by SMS, staff confirms and coins are debited atomically.
- **Per-business Customer ID**: auto-generated sequential code (`prefix + AA001...`) stored on the wallet.
- **Earn limits & activation**: minimum purchase ETB, max coins per transaction, max wallet balance, sticky redeem activation threshold, join bonus coins.
- **Campaigns**: time-bounded `MULTIPLIER` (highest active wins) and `BONUS_COINS`.
- **Coin expiry**: scheduled daily FIFO ledger replay; warns 7 days before expiry; writes negative `EXPIRE` rows idempotently.
- **Fraud flags**: advisory post-commit signals (`EARN_VELOCITY`, `HIGH_EARN_AMOUNT`), never block earns, resolvable by Super Admin.
- **Push notifications (FCM) + SMS mirror**: coins earned, redemption used, expiry warning, campaign, admin broadcast; FCM or console provider; GeezSMS or console SMS provider.
- **SMS payment ingestion** (`POST /sms/ingest`, WIP): parses payment SMS from allowlisted senders (`PAYMENT_SMS_SENDERS`), deduplicates by idempotency key, awards/registers customers, or returns candidates for name-only matches.
- **Privacy**: consent version recorded, account deletion anonymizes personal data while keeping the pseudonymous ledger.
- **Super Admin translations management**: `translations` table + `/admin/translations` page to edit `en/am/om/so` strings.
- **Staff app features**: offline earn queue with idempotency keys, camera QR scan, phone redeem, redemption verification, shift history, app lock (PIN/biometric).
- **App lock** (mobile): PIN/biometric lock hosted at app root.

---

## 3. Non-negotiable domain rules (from `CLAUDE.md`)

1. **Coins are business-specific** — every ledger entry, balance, redemption and service belongs to one `businessId`; coins can never be converted to cash or move between businesses; a customer's balance is a map `{businessId: coins}`.
2. **Earning is server-computed** — staff enters only ETB; never accept a client-supplied coin amount.
3. **Redemption is a short-lived, single-use code** — `PENDING` → `USED` atomically with wallet debit and stock decrement; expired codes → `EXPIRED`; replays fail.
4. **The ledger (`transactions`) is append-only and authoritative** — balance = `SUM(transactions.coins)` per `(customer_id, business_id)`; `coin_wallets.balance` is a cache updated in the same transaction; never `UPDATE`/`DELETE` ledger rows; balances never go negative.
5. **Every important action writes an audit log** — insert-only `audit_logs`, `actor_id`/`entity_id` are plain strings (no FKs) so rows outlive actors; coin movements write audit in-transaction.
6. **Tenant isolation is mandatory** — staff act only for their single business; owners only on owned businesses; clients only on their own data; every business-scoped query filters by `business_id`; enforced by `TenantGuard` + `TenancyService` in services.
7. **Money and coin units** — ETB is `numeric(12,2)` exact decimal; coins are signed integers (`EARN > 0`, `REDEEM`/`EXPIRE < 0`, `ADJUST` either); times stored UTC, shown in `Africa/Addis_Ababa`.
8. **Languages from day one** — `en`, `am`, `om` (now also `so`); no hardcoded user-facing strings; stable machine-readable API error codes.

### Roles

| Role | Surface | Can | Cannot |
| --- | --- | --- | --- |
| `SUPER_ADMIN` | Web `/admin` | Manage/approve/suspend/delete businesses, manage owners & customers, view global stats/reports/audit/fraud, broadcast notifications, manage subscriptions/cards/translations, adjust coins with audit | Award coins as staff, edit a business's ledger |
| `OWNER` | Web `/owner` | Manage own business profile, coin rule, services (with image upload), staff, campaigns, cards, customers (filters/analytics/activation/SMS opt-out/add customer), transactions, reports, view subscription | See/edit other businesses, approve businesses, touch ledger |
| `STAFF` | Mobile staff shell | Scan client QR, award coins (QR/phone/Customer ID/card), confirm redemption codes, phone-OTP redemption, view services/shift history | Dashboards/settings/reports, coin rules, other businesses |
| `CLIENT` | Mobile client shell | Discover/join businesses, view per-business wallets/history, transfer coins within one business, generate QR, request redemption, view notifications, edit profile/avatar, delete account | Award coins, confirm codes, see other clients |

Each `User` has exactly one role. Staff link to one business via `staff.user_id` unique. Owners may own multiple businesses (web has a business switcher).

---

## 4. Architecture

```
            ┌──────────────────────────────┐
 mobile ───▶│  REST API (NestJS, :3001)    │ ──▶ PostgreSQL 17
 (Flutter)  │  /api/v1 + Swagger /docs     │    (Prisma 7 + pg adapter)
 web ────▶  │  auth, coin engine, admin,   │
 (Next.js)  │  owner/client APIs, push/SMS │
            └──────────────────────────────┘
                 ▲
        web + mobile both call the same API.
        Coins are computed server-side; wallets cache SUM(transactions.coins).
        Uploaded images served at /uploads/<file> from backend/uploads (or volume).
```

### Backend (NestJS 12, ESM, TypeScript 6)

- Bootstrap (`src/main.ts`): global prefix `api/v1`, Helmet headers (CSP off, HSTS in prod), HTTPS redirect in prod behind trusted proxy, static `/uploads`, `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`), explicit CORS allowlist from `CORS_ORIGINS` (`*` rejected with credentials), Swagger only outside production, shutdown hooks, port `PORT` (default 3001).
- Global provider stack (`src/app.module.ts`): `ThrottlerGuard` (100 req/60 s per IP default) → `JwtAuthGuard` (all routes protected unless `@Public()`) → `RolesGuard` (`@Roles()`) → `TenantGuard` (business-scoped routes), global `ThrottlerExceptionFilter`.
- Error envelope: `{ statusCode, error, code, message, requestId }` with stable codes for i18n.
- Lists use cursor pagination (`?cursor=&limit=` → `{ data, nextCursor }`); some owner customer sorts use offset cursors.
- Prisma only through `PrismaService` (`@prisma/adapter-pg`, generated client in `src/generated/prisma`, git-ignored).

### Backend modules (`backend/src/`)

| Module | Responsibility |
| --- | --- |
| `admin` | Super Admin: stats, customers, owners CRUD/reset/delete, customers CRUD/reset/delete, broadcast, audit logs; translation admin in `translations` |
| `audit` | `AuditService.record` insert-only writer (fire-and-forget except in money transactions) |
| `auth` | register, OTP request/verify, password login, refresh rotation, `/me`, token service, OTP service + SMS providers |
| `businesses` | Business CRUD (`/businesses/:id`) and admin business management (`/admin/businesses`) |
| `campaigns` | Campaign CRUD per business |
| `cards` | Physical card generation/assignment/editing/status/deletion, design uploads, client transfers |
| `client` | Client-facing catalog/discover, join, wallets, redemptions list, transactions, notifications, profile/avatar |
| `coin-engine` | Client QR, redemption request/confirm, phone-OTP redemption, staff earn, expiry cron, fraud service, coin math/lots, staff binding |
| `coin-rules` | Coin rule CRUD + limit validation |
| `common` | API error helper, auth types, categories, CSV, customer-code allocator, duration, pagination, phone normalization, decorators, guards, filters, testing helpers |
| `customers` | Owner customer list/filters/analytics/add-by-phone/activate wallet/SMS opt-out |
| `fraud-flags` | Admin fraud flag list/resolve |
| `health` | `GET /health` |
| `privacy` | Consent + `POST /me/delete` anonymization |
| `push` | FCM/console providers, `PushService`, device token API |
| `reports` | Daily/weekly/monthly reports, CSV, admin reports |
| `services` | Service CRUD + image upload |
| `sms` | `SmsService` (console/geezsms), test SMS, SMS payment ingest/parser |
| `staff-management` | Owner staff onboarding/deactivate/reset password |
| `staff-shift` | Staff shell reads: today's shift, redemption lookup, services |
| `subscriptions` | Subscription plan CRUD/history (owner + admin) |
| `tenancy` | `TenancyService.assertBusinessAccess` |
| `transactions` | Transaction list/query/CSV |
| `translations` | Translation catalog CRUD + locale bundle endpoints |
| `uploads.ts` | Upload directory + file deletion helper |
| `generated/prisma` | Generated Prisma client (not committed) |

### Key coin-engine implementation details

- **Earn** (`earn.service.ts`): identifies client via QR token (`LCARD:` physical card token or signed 2-min QR), phone, or Customer ID. Serializable transaction with up to 3 retries on `P2034`. Resolution order: module `evaluateEarn()` → min purchase → exact integer math (`coin-math.ts`, santim `bigint`) → multiplier (best active `MULTIPLIER` campaign, else rule `bonusMultiplier`) → per-tx cap → wallet room cap → daily limit (Addis day boundary) → wallet upsert with conditional activation threshold → ledger row → `coins.earned` audit (+ `wallet.activated` audit if threshold crossed). Idempotency via unique `(business_id, idempotency_key)`; replays return original result. Fraud flags and push/SMS fire after commit.
  - Staff creating new unclaimed customers by phone is capped by `STAFF_NEW_PHONES_PER_DAY` (default 50) per staff per Addis day.
  - Client QR verification accepts up to 24 h after expiry (`EARN_QR_GRACE_SECONDS`) for offline-queued earns.
- **Redemption** (`redemption.service.ts`): request checks active service/business, activation threshold, balance, stock; creates PENDING code (5 min TTL, price snapshot, idempotency unique); no coin hold. Confirm: staff binding + same business; idempotency replay; validates status/expiry; in one transaction: threshold activation check, conditional claim `PENDING AND expiresAt > now`, conditional wallet debit `balance >= price`, conditional stock decrement, `REDEEM` ledger row, audit; fires push on success.
  - Phone redemption: OTP request sends 6-digit `REDEEM` code (60 s cooldown, 5/hour cap); confirm verifies OTP then atomically decrements wallet/stock, creates a USED redemption + REDEEM ledger + audit, notifies push/SMS.
- **Expiry** (`expiry.service.ts`): cron `COIN_EXPIRY_CRON` (default `0 3 * * *` Africa/Addis_Ababa). Replays each positive wallet FIFO (`coin-lots.ts`) to compute expired unspent coins, sends 7-day warning notifications, writes negative `EXPIRE` row with conditional debit. Idempotent because EXPIRE rows consume lots.
- **Fraud** (`fraud.service.ts`): `EARN_VELOCITY` (default 5 earns / 10 min) and `HIGH_EARN_AMOUNT` (default 10,000 ETB), thresholds from env; advisory only.
- **Coin math** (`coin-math.ts`): pure exact integer/santim math; tests cover rounding, caps, min spend, daily limits.
- **Money helper in cards** (`cards.service.ts`): card batch uses `etbPerCoin`/`bonusMultiplier` stored on card; assign loads `computeEarnCoins(amount, cardRule)` as EARN with `referenceId: card:<code>`, idempotency `card-assign:<cardId>`, wallet activated immediately; amount edit appends ADJUST with `referenceId: card-amount-adjust:<cardId>`, delta computed from ledger sum; transfer uses two ADJUST rows with shared `xfer-<uuid>` reference plus a fee ADJUST row (`xfer-<uuid>-fee`), charges 10% rounded up, enforces `maxWalletBalance` fully on the recipient credit (reject whole transfer).

### Database model — 18 tables (`backend/prisma/schema.prisma`)

Enums: `Role`, `UserStatus`, `Language` (`EN/AM/OM/SO`), `BusinessStatus`, `StaffStatus`, `ServiceStatus`, `TransactionType`, `RedemptionStatus`, `CampaignType`, `CampaignStatus`, `Plan`, `SubscriptionStatus`, `PhysicalCardStatus`, `FraudFlagType`.

| Table | Key fields / notes |
| --- | --- |
| `users` | uuid id, unique `phone` (E.164), unique nullable `email`, `full_name`, `bio`, `avatar_url`, `password_hash` (Argon2id), `role`, `status`, `language`, `phone_verified_at`, `claimed_at` (null = unclaimed), `created_by_business_id`, `created_by_user_id`, `sms_opt_out`, `consented_at`, `consent_version`, `deleted_at`, `created_at` |
| `refresh_tokens` | `user_id` FK cascade, unique `token_hash` (SHA-256 hex), `expires_at`, `revoked_at` |
| `businesses` | `owner_id` FK restrict, name, logo, category, description, address, city, `customer_id_prefix`, `next_customer_seq`, `status` (PENDING/ACTIVE/SUSPENDED) |
| `staff` | unique `user_id` (one business per staff), `business_id`, `status` ACTIVE/SUSPENDED |
| `coin_rules` | unique `business_id`: `etb_per_coin` numeric(12,2), `bonus_multiplier` numeric(4,2), `coin_expiry_days`, `daily_limit_per_customer`, nullable `min_purchase_etb`, `max_coins_per_transaction`, `max_wallet_balance`, `redeem_activation_coins`, `join_bonus_coins` (default 0), `active` |
| `coin_wallets` | PK `(customer_id, business_id)`, cached `balance` int, `customer_code` (unique per business), `activated_at` (sticky activation), indexes |
| `services` | `business_id`, name, description, `price_coins` int, nullable `stock` (null = unlimited), `image_url`, status ACTIVE/INACTIVE |
| `transactions` | append-only ledger: type EARN/REDEEM/ADJUST/EXPIRE, `customer_id`, `business_id`, optional `staff_id`, `amount_etb` numeric(12,2), signed `coins` int, `reference_id`, `idempotency_key`, unique `(business_id, idempotency_key)`, multiple indexes |
| `redemptions` | `customer_id`, `service_id`, `business_id`, unique raw `code`, status PENDING/USED/EXPIRED/CANCELLED, `price_coins` snapshot, `expires_at`, `used_at`, `staff_id`, `idempotency_key`, unique `(business_id, idempotency_key)` |
| `campaigns` | `business_id`, type MULTIPLIER/BONUS_COINS, `multiplier`, `starts_at`, `ends_at`, status DRAFT/ACTIVE/ENDED |
| `fraud_flags` | `business_id`, `customer_id`, optional `staff_id`/`transaction_id`, type, JSON `metadata`, `resolved_at`, `resolved_by`, `resolution` |
| `notifications` | `user_id`, `title`, `body`, `read` bool, `created_at` |
| `subscriptions` | `business_id`, plan FREE/STANDARD/PREMIUM, `starts_at`, `ends_at`, status ACTIVE/EXPIRED/CANCELLED |
| `audit_logs` | append-only, string `actor_id`, `action`, `entity`, `entity_id`, JSON `metadata` |
| `otp_codes` | append-only, `phone`, `purpose` (LOGIN/REDEEM), `code_hash`, `expires_at`, `used`, `attempts` |
| `device_tokens` | unique `token` (512), `user_id`, `platform` android/ios, timestamps |
| `physical_cards` | `business_id`, unique `card_code`, unique `qr_token`, `design_template`, `front_image_url`, `back_image_url`, `etb_per_coin`, `bonus_multiplier`, status GENERATED/ACTIVE/DISABLED, `customer_id`, `assigned_at`, `assigned_by_id`, `created_by_id` |
| `translations` | PK `key`, columns `en`, `am?`, `om?`, `so?`, `source?` |

**Migrations** (`backend/prisma/migrations/`, 17 applied in order):
`20261210043056_init`, `add_refresh_tokens`, `coin_engine`, `platform_mgmt`, `security_privacy_push`, `add_user_full_name`, `add_coin_limits`, `add_redeem_activation`, `backfill_wallet_activated_at`, `phone_otp_profile_unclaimed`, `add_physical_cards`, `card_front_back_images`, `add_join_bonus_coins`, `add_customer_code`, `add_physical_card_rule`, `add_translation_table`, `add_language_so`.

Seed (`backend/prisma/seed.ts`): wipes seeded tables; creates Super Admin (`admin@loyalty.et`), History Hotel business + owner (`owner@historyhotel.et`), 2 staff, 5 services, 3 clients, EARN/REDEEM/EXPIRE/ADJUST transactions, active multiplier campaign, active subscription, sample notifications, one open fraud flag. Shared password `Dev12345!` (override with `SEED_PASSWORD`). Also verifies wallet-balance-vs-ledger consistency.

---

## 5. API reference (all routes `/api/v1`)

Auth: `Authorization: Bearer <accessToken>` unless marked public. Errors use `{ statusCode, error, code, message, requestId }`.

### Auth / profile (`auth`, `privacy`)
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/auth/register` | full name + phone + password (client), consent; rate 5/min |
| POST | `/auth/otp/request` | rate 5/min; per-phone 5 per 10 min, daily cap `SMS_OTP_DAILY_CAP` (default 1000) |
| POST | `/auth/otp/verify` | code single-use, max 5 wrong attempts; creates/claims CLIENT if needed, requires terms, returns token pair + claimed coin summary |
| POST | `/auth/login` | phone or email + password (6–128 chars), all roles; rate 10/min; Argon2id verify with dummy hash for missing users |
| POST | `/auth/refresh` | opaque 256-bit refresh token, rotated; replay → 401 `INVALID_REFRESH_TOKEN`; rate 30/min |
| GET | `/me` | profile + owned businesses + staff business |
| POST | `/me/delete` | `{ confirmation: "DELETE", password? }` anonymize + revoke sessions/devices, retain ledger; owner must transfer business first |

### Client (`client`, `coin-engine`, `cards`, `push`)
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/client/businesses` | ACTIVE businesses with coinRule + active services + joined/affordable flags; filters `search`, `city`, `category`, `joined`, `affordable`, `sortBy` (`name`/`servicePrice`/`etbPerCoin`/`joinBonus`), `sortDir`, cursor |
| GET | `/client/businesses/categories` | category keys + active business counts |
| POST | `/client/businesses/:businessId/join` | creates wallet (with join bonus ADJUST if configured), allocates Customer ID |
| GET | `/client/businesses/:businessId/services` | active catalog, search + cursor |
| GET | `/client/wallets` | per-business balance, customerCode, activated, threshold, coinsToActivate |
| GET | `/client/redemptions` | own redemption codes (paged) |
| GET | `/client/transactions` | own ledger history (paged) |
| GET | `/client/notifications` | own notifications (paged) |
| PATCH | `/client/profile` | language, fullName, email, bio |
| POST | `/client/profile/avatar` | multipart avatar upload |
| DELETE | `/client/profile/avatar` | remove avatar |
| GET | `/client/qr` | signed 2-minute identity QR JWT (30/min) |
| POST | `/client/redemptions` | `{ serviceId, idempotencyKey }` → PENDING 5-min code (10/min) |
| POST | `/client/transfers` | `{ businessId, recipientPhone, coins }` client-to-client within one business; charges 10% fee rounded up (sender debited `coins + fee`, recipient gets `coins`) |
| POST | `/notifications/devices` | register device token |
| DELETE | `/notifications/devices` | unregister device token |

### Staff (`coin-engine`, `staff-shift`)
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/staff/earn` | `{ clientToken \| phone \| customerCode, amountEtb, idempotencyKey }` |
| POST | `/staff/redemptions/confirm` | `{ code, idempotencyKey? }` atomic redeem |
| POST | `/staff/redemptions/phone-request` | `{ serviceId, phone \| customerCode }` send REDEEM OTP |
| POST | `/staff/redemptions/phone-confirm` | `{ serviceId, phone \| customerCode, code, idempotencyKey }` |
| GET | `/staff/shift` | today's shift summary |
| GET | `/staff/redemptions/lookup` | lookup redemption by code |
| GET | `/staff/services` | active services for staff business |

### Owner / business-scoped (`businesses`, `coin-rules`, `services`, `campaigns`, `staff-management`, `customers`, `transactions`, `reports`, `subscriptions`, `cards`)
| Method | Path | Notes |
| --- | --- | --- |
| GET/PATCH | `/businesses/:businessId` | profile |
| GET/POST | `/businesses/:businessId/coin-rules` | list/create rule |
| PATCH/DELETE | `/businesses/:businessId/coin-rules/:ruleId` | update/delete |
| GET/POST | `/businesses/:businessId/services` | list/create |
| PATCH/DELETE | `/businesses/:businessId/services/:serviceId` | update/delete (blocked if redemptions exist) |
| POST | `/businesses/:businessId/services/:serviceId/image` | multipart PNG/JPEG/WebP ≤5 MB, magic-byte checked |
| GET/POST | `/businesses/:businessId/campaigns` | list/create |
| PATCH/DELETE | `/businesses/:businessId/campaigns/:campaignId` | update/delete |
| GET/POST | `/businesses/:businessId/staff` | list/create (temp password returned once) |
| PATCH | `/businesses/:businessId/staff/:staffId` | ACTIVE/SUSPENDED |
| POST | `/businesses/:businessId/staff/:staffId/reset-password` | new temp password |
| GET | `/businesses/:businessId/customers` | filters: search, status ACTIVE/LOCKED, claimed CLAIMED/UNCLAIMED, language, smsOptOut, min/max balance, from/to, frequency, sort + cursor |
| POST | `/businesses/:businessId/customers` | add customer by phone (+ optional name, language, initialCoins); join bonus/initial coins as ADJUST; SMS welcome |
| GET | `/businesses/:businessId/customers/analytics` | totals, active/locked, claimed/unclaimed, SMS counts, coins, new 7/30d, languages, top 5 customers |
| POST | `/businesses/:businessId/customers/:customerId/activate-wallet` | requires reason, audit-logged, no ledger row |
| POST | `/businesses/:businessId/customers/:customerId/sms-opt-out` | toggle `smsOptOut` |
| GET | `/businesses/:businessId/transactions` | filters type/from/to/staffId/customerId; `format=csv` |
| GET | `/businesses/:businessId/reports` | `period=daily\|weekly\|monthly`, from/to, `format=csv` |
| GET | `/businesses/:businessId/subscriptions` | plan history |
| GET | `/businesses/:businessId/cards` | list physical cards (owner scope) |
| POST | `/businesses/:businessId/cards/assign` | `{ cardCode, phone, fullName, amountEtb }` |
| PATCH | `/businesses/:businessId/cards/:cardId/status` | GENERATED/ACTIVE/DISABLED |
| PATCH | `/businesses/:businessId/cards/:cardId/amount` | edit loaded amount via ADJUST ledger row |

### Super Admin (`admin`, `fraud-flags`, `businesses`, `reports`, `subscriptions`, `cards`, `sms`, `translations`)
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/admin/stats` | platform totals, 14-day chart, status breakdowns |
| GET | `/admin/customers` | search customers |
| GET | `/admin/audit-logs` | filters by action/entity |
| POST/PATCH/DELETE | `/admin/owners[/:ownerId]` (+ `POST .../reset-password`) | manage owner accounts (delete blocked if own business) |
| POST/PATCH/DELETE | `/admin/customers[/:customerId]` (+ `POST .../reset-password`) | manage client accounts (delete blocked with ledger history) |
| POST | `/admin/notifications/broadcast` | title, body, audience (all or one role) |
| POST/GET | `/admin/businesses` | create/list (search/status filter) |
| PATCH/DELETE | `/admin/businesses/:businessId` | edit/delete (delete blocked with ledger history) |
| POST | `/admin/businesses/:businessId/approve` | PENDING → ACTIVE |
| POST | `/admin/businesses/:businessId/suspend` | suspend (keeps ledger) |
| GET/POST | `/admin/businesses/:businessId/subscriptions` | list/assign |
| PATCH | `/admin/subscriptions/:subscriptionId` | update/cancel |
| GET | `/admin/fraud-flags` | filter open/resolved/type |
| PATCH | `/admin/fraud-flags/:flagId/resolve` | resolution note |
| GET | `/admin/reports` | platform reports + CSV |
| POST | `/admin/businesses/:businessId/cards/generate` | batch generate cards |
| POST | `/admin/cards/upload-design` | upload card front/back design |
| GET | `/admin/businesses/:businessId/cards` | list cards |
| PATCH | `/admin/businesses/:businessId/cards/logo` | set business logo |
| PATCH/DELETE | `/admin/businesses/:businessId/cards/:cardId` | edit/delete card |
| DELETE | `/admin/businesses/:businessId/cards` | delete all cards (incl. assigned) |
| POST | `/sms/test` | send test SMS (Super Admin) |
| POST | `/sms/ingest` | WIP payment SMS ingestion (see §2; currently guarded by global auth/role/tenant stack, route-level role TODO) |
| GET | `/translations` | list/filter missing |
| GET | `/translations/key/:key` | single key |
| POST | `/translations` | update/restore a translation key |
| GET | `/translations/i18n/:locale` | locale bundle |

### Health
`GET /health` → `{ status: "ok", db: "up" }` (health module).

---

## 6. Web app (`web/`)

- **Stack**: Next.js 16.5 App Router, React 19.3, Tailwind CSS 4.3, next-intl 4, openapi-fetch + `openapi-typescript` generated types (`web/lib/api/schema.d.ts` from `web/openapi/loyalty-api.json`), `qrcode` for card/QR previews.
- **Locales**: `messages/en.json`, `am.json`, `om.json`, `so.json`; middleware is `web/proxy.ts` (redirects `/` → `/en`); `web/i18n/{routing,navigation,request,merge-overrides.js}`. `so` supported alongside the other three.
- **Auth session design**: access token in memory; refresh token in httpOnly cookie set by route handlers `app/api/auth/{refresh,session,logout}` (isolated cookies for admin vs owner); protected shells bootstrap via `/api/auth/session`; API re-checks role on every request.
- **Role middleware / guards**: `components/auth/require-auth.tsx`, providers in `lib/auth` and `lib/business` (business switcher for owners of multiple businesses).
- **Landing + legal pages**: `/[locale]`, `/[locale]/legal/{terms,privacy,coin-policy}`.
- **Generated API typing**: run API locally, `curl http://localhost:3001/docs-json -o web/openapi/loyalty-api.json`, then `npm --prefix web run api:types`.

### Super Admin pages (`/[locale]/admin/...`)

| Route | Page |
| --- | --- |
| `/admin/login` | Super Admin email + password sign-in |
| `/admin` | dashboard: stat cards, coins issued vs redeemed chart, breakdowns |
| `/admin/businesses` | list/filter, register/edit, approve/suspend, delete, detail drawer |
| `/admin/owners` | owner accounts: create (temp password once), edit, reset password, delete, detail |
| `/admin/customers` | client accounts: search, create (phone; OTP-only), edit, suspend/activate, delete |
| `/admin/fraud` | fraud flags, filters, resolve with note |
| `/admin/broadcast` | send notifications to all or one role |
| `/admin/reports` | daily/weekly/monthly report + CSV export |
| `/admin/cards` | physical card batch generation/design/management per business |
| `/admin/audit-logs` | audit trail with filters + metadata drawer |
| `/admin/translations` | translation catalog editor (en/am/om/so, missing-only filter) |
| `/admin/settings` | account, language, sign out, runtime info |

(Note: the admin subscriptions page was removed from the web UI in recent commits; subscription endpoints still exist on the API.)

### Business Owner pages (`/[locale]/owner/...`)

| Route | Page |
| --- | --- |
| `/owner/login` | Owner email + password sign-in |
| `/owner` | dashboard: customers, coins issued/redeemed, revenue influenced, chart, top services, recent transactions |
| `/owner/profile` | business profile (name, category, city, address, description, logo) |
| `/owner/coin-rules` | etb per coin, multiplier, expiry, daily limit, min purchase, per-tx cap, max wallet, activation threshold, join bonus, live calculator |
| `/owner/services` | service catalog CRUD + image upload |
| `/owner/staff` | create staff (temp password), deactivate/reactivate, reset password |
| `/owner/customers` | filters (search, status, app status, language, SMS opt-out, balance range, join dates, visit frequency) + analytics summary, detail drawer with transaction history, activate wallet (reason), SMS opt-out toggle, **Add customer** by phone only |
| `/owner/transactions` | filters (type, date) + CSV export |
| `/owner/campaigns` | multipliers with presets (double coins, birthday bonus), date range, status |
| `/owner/cards` | view/assign business physical cards, edit amount/status |
| `/owner/reports` | daily/weekly/monthly report, chart, top services, CSV |
| `/owner/subscription` | current plan and history |

Shared UI components in `components/admin/` (DataTable, StatCard, ConfirmDialog, Drawer, charts, badges, form controls, toast, pagination-bar, generated-password-alert) and `components/cards/master-card-preview.tsx`; owner sidebar/topbar in `components/owner/`.

---

## 7. Mobile app (`mobile/`)

- **Stack**: Flutter 3.47 / Dart 3.13, Material 3, `flutter_riverpod` 3, `go_router` 18, `dio` 5, `flutter_secure_storage`, `shared_preferences`, `qr_flutter`, `screen_brightness`, `mobile_scanner`, `connectivity_plus`, `firebase_core`/`firebase_messaging`, `local_auth`, `image_picker`, `intl`, `flutter_localizations`.
- **Version**: `0.1.0+3` (`mobile/pubspec.yaml`).
- **API base URL**: defaults to production `https://loyalty.oneco.solutions` (no localhost/emulator default). Override with `--dart-define=API_BASE_URL=http://10.0.2.2:3001` (plain HTTP only allowed for `10.0.2.2`/`localhost` per `network_security_config.xml`).
- **Locales / l10n**: ARB files `lib/l10n/app_{en,am,om,so}.arb` (en has ~604 lines / ~209+ keys), `flutter gen-l10n` generates `app_localizations*.dart`. `om` uses fallback Material delegates in `core/localization/fallback_localizations.dart`.
- **Session/storage**: tokens in `flutter_secure_storage` via `SessionManager`; access token also in memory; locale/offline caches in shared prefs; tokens never in logs.
- **Feature-first layout** (`lib/features/<feature>/{data,domain,application,presentation}`): auth, consent, discover, home, wallet, history, notifications, profile, qr, redeem, push, security (app lock), staff.
- **Core** (`lib/core/`): config (`AppEnv`), localization, models, network (`dio_provider`, `api_exception`, `auth_events`), router (`app_router.dart`), session, storage, theme (design/theme/theme mode), utils (idempotency, jwt, ledger_format, phone), widgets (async_view, brand, premium_auth, ui_kit).

### Route map (`app_router.dart`)

- Auth/onboarding: `/splash`, `/language`, `/consent`, `/policy/:doc`, `/login`
- Client shell (StatefulShellRoute 5 tabs): `/home`, `/discover`, `/wallet`, `/history`, `/profile`
- Client extras: `/notifications`, `/transfer`, `/business/:businessId`, `/qr`, `/redeem`
- Staff shell: `/staff`, `/staff/scan`, `/staff/amount`, `/staff/phone-redeem`, `/staff/success`, `/staff/verify`, `/staff/redemption/:code`, `/staff/redemption-success`, `/staff/history`

### Client experience

- First launch: language picker → consent screen (Terms, Privacy, Coin Policy checkboxes; policy screens) → sign in/sign up with phone + 6-digit OTP (new/unclaimed phones auto-created/claimed); staff/password accounts toggle "Sign in with password".
- Role decides shell from `/me`: CLIENT → client shell, STAFF → staff shell.
- **Home**: greeting with avatar/initials, one wallet card per joined business (balance, activation progress bar/threshold or Active badge), Discover CTA when no wallets, QR hint, offline cache banner.
- **Discover**: search, category chips (from server categories: cafe/hotel/restaurant/shop/other), filters/sort, business cards → detail with Join, wallet card, services list with Redeem (disabled until joined and activated).
- **Wallet / Transfer**: wallet balances; client-to-client transfer screen (`/transfer`) by recipient phone within one business (if server allows).
- **Redeem flow**: confirm dialog → 5-minute code screen with countdown/waiting/success/expired states; coins deducted only after staff confirm.
- **History**: append-only ledger entries across businesses (Earned/Spent/Expired/Adjusted).
- **Notifications**: in-app list + push handling (foreground banner 6 s → `/notifications`, background/terminated tap → `/notifications`).
- **Profile**: avatar upload/remove (≤1024 px resize), name/email/bio edit (bio private), language switcher, sign out, delete account (password if set, confirmation `DELETE`, explains anonymization + ledger retention).
- **QR**: signed identity QR with 2-min token; refresh on demand; screen brightness boost (client QR refresh 90 s per `AppEnv.qrRefreshSeconds`).
- **App lock**: PIN/biometric (`local_auth`) root host.

### Staff experience

- **Staff home**: today's shift summary, quick actions for scan/verify/phone redeem/history.
- **Scan & earn**: camera scan of client QR (or card QR), or phone/Customer ID path; enter ETB amount; preview; reward success screen showing coins/balance/fraud flags.
- **Offline earn queue**: pending earns stored in shared prefs with idempotency key; auto-retried on connectivity restore (`connectivity_plus`); rejected earns surfaced; offline-synced earns use QR grace window (24 h). Redemption confirmation requires internet by design.
- **Verify redemption**: scan/enter code, confirm; success screen.
- **Phone redeem**: pick service, look up by phone/Customer ID, send OTP, enter customer's code, confirm.
- **Shift history**: list of staff actions for the day.
- **Push**: `MessagingFacade` seam, `PushHost`, `PushService` register/unregister device token after login/logout, `onTokenRefresh`, channel `loyalty_updates` (created natively in `MainActivity.kt`).

---

## 8. Localization (i18n)

- Locale codes: `en`, `am`, `om`, `so` (never `am-ET`/`om-ET` as keys).
- Web: `web/messages/{en,am,om,so}.json` with `next-intl`; ICU plurals; format numbers/dates with next-intl.
- Mobile: ARB files + gen-l10n; fallback delegates for `om`/`so` framework chrome where Flutter lacks Material translations.
- Backend: stable error codes + message templates mirrored over SMS/push; `translations` table imports all strings (with `source`) and lets Super Admin edit via `/admin/translations` or API; `backend/prisma/import-translations.ts`, `backend/import-translations.*` and `count/verify-translations.*` helper scripts exist.
- Phone format: display `09xx xxx xxx`; store E.164 `+2519xxxxxxxx`; normalization strips separators/`+`, converts `0...` 10-digit to `251...`, rejects placeholders (`0900000000`, `09700000000`, `251700000000`, `251970000000`, all-repeated digits) and anything not matching `/^251\d{9}$/` (earn/cards use `/^\+251[79]\d{8}$/`).
- Currency display `ETB 1,250.00` or `ETB 1,250`; API stores exact decimals.
- Translations in `am`/`om`/`so` are drafts pending native-speaker review.

---

## 9. Security & privacy

- **Transport/headers**: Helmet on every response (HSTS 1 year + subdomains in production, nosniff, frameguard, referrer policy), HTTPS 308 redirect in production behind trusted proxy, explicit CORS origin whitelist (never `*` with credentials), Swagger disabled in production, `x-powered-by` disabled.
- **Authentication**: JWT access ~15 min (`JWT_ACCESS_SECRET`, HS256 pinned), opaque 256-bit refresh token stored hashed (SHA-256) in `refresh_tokens`, rotated on every refresh (revoked replay → 401), Argon2id passwords (`@node-rs/argon2`), dummy-hash verification for nonexistent users to avoid timing/user enumeration.
- **OTP**: 6 digits, SHA-256 stored, TTL 300 s, single-use conditional update, max 5 wrong attempts, max 5 requests per 10 min per phone on top of IP throttling; daily cap `SMS_OTP_DAILY_CAP`; REDEEM OTP 60 s cooldown / 5 per hour.
- **Rate limits (per IP, 60 s)**: default 100, `otp/request` 5, `otp/verify` 10, `login` 10, `register` 5, `refresh` 30, client QR 30, redeem request 10; 429 returns `code: RATE_LIMITED`.
- **Authorization**: `@Public()` opt-out of global JWT guard; `@Roles()` for role restriction; `TenantGuard` checks any `businessId` in params/body/query via `TenancyService.assertBusinessAccess`; services repeat the check before scoping queries. Staff binding verified via `requireStaffBinding` (active staff row for the user).
- **Client QR**: server-signed 2-minute JWT with `CLIENT_QR_SECRET` (falls back to `JWT_ACCESS_SECRET`); identifies client only, never embeds balances; earn accepts 24 h grace for offline queue.
- **Idempotency**: `(business_id, idempotency_key)` unique on `transactions` and `redemptions`; duplicate submits return original result (200) or 409 `IDEMPOTENCY_KEY_CONFLICT` for different request; redemption code single-use via conditional update.
- **Uploads**: service images/avatars/card designs constrained to PNG/JPEG/WebP up to 5 MB, checked by magic bytes; stored in `backend/uploads/` (git-ignored) served at `/uploads/<file>`.
- **Logging hygiene**: never log passwords, tokens, QR codes, full phone numbers (mask), SMS token/redacted request URL; console SMS only in development.
- **Push/SMS seam**: FCM provider chosen from `FCM_SERVICE_ACCOUNT_JSON` → `GOOGLE_APPLICATION_CREDENTIALS` → `FCM_PROJECT_ID` → console; malformed credentials log error and fall back to console. SMS provider `console` or `geezsms` (`SMS_ENABLED=true`), no-op when disabled/test, failures never break business actions; users not ACTIVE or opted out skipped; SMS messages >160 chars chunked at 153.
- **Privacy**: consent recorded (`consented_at`, `consent_version`); account deletion anonymizes user row (phone tombstone, name/email/bio/avatar cleared), revokes refresh tokens/device tokens, keeps ledger pseudonymized; owner deletion requires transferring business first; password accounts must re-enter password. Policy pages under `/{locale}/legal/{terms,privacy,coin-policy}` and mobile `/policy/:doc`.
- **Known open item from CLAUDE.md**: `redemptions.code` is stored raw (unique column); confirm before launch whether to hash it like OTPs/QR tokens.

---

## 10. Environment variables

### Root `.env` (optional, Docker Compose local)
`POSTGRES_USER` (loyalty), `POSTGRES_PASSWORD` (loyalty_dev_password), `POSTGRES_DB` (loyalty), `POSTGRES_PORT` (5432).

### `backend/.env`
| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | development/production/test |
| `PORT` | API port (default 3001) |
| `DATABASE_URL` | PostgreSQL connection string |
| `CORS_ORIGINS` | comma-separated allowed origins |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | signing secrets (generate `openssl rand -hex 32`) |
| `JWT_ACCESS_TTL` (15m) / `JWT_REFRESH_TTL` (30d) | token lifetimes |
| `CLIENT_QR_SECRET` | signs client identity QR (falls back to access secret) |
| `OTP_TTL_SECONDS` (300) | OTP lifetime |
| `SMS_OTP_DAILY_CAP` (1000) | daily OTP SMS cap |
| `SMS_ENABLED` (false) / `SMS_PROVIDER` (console\|geezsms) | SMS gateway |
| `GEEZSMS_TOKEN` / `GEEZSMS_SENDER` / `GEEZSMS_SHORTCODE_ID` | GeezSMS credentials (secret; whitelist IP on provider side) |
| `FCM_SERVICE_ACCOUNT_JSON` / `GOOGLE_APPLICATION_CREDENTIALS` / `FCM_PROJECT_ID` | FCM push credentials |
| `ANDROID_NOTIFICATION_CHANNEL_ID` (`loyalty_updates`) | Android push channel |
| `COIN_EXPIRY_CRON` (`0 3 * * *` Addis) | expiry schedule |
| `FRAUD_EARN_VELOCITY_COUNT` (5) / `FRAUD_EARN_VELOCITY_WINDOW_MINUTES` (10) / `FRAUD_HIGH_EARN_ETB` (10000) | advisory fraud thresholds |
| `STAFF_NEW_PHONES_PER_DAY` (50) | staff cap for creating unclaimed customer phones per Addis day |
| `PAYMENT_SMS_SENDERS` | comma-separated allowlist for `/sms/ingest` |
| `TEST_DATABASE_URL` | dedicated DB for `test:int` (tests truncate — never dev DB) |
| `SEED_PASSWORD` | override seed password (default `Dev12345!`) |
| `TZ` | `Africa/Addis_Ababa` |
| `BACKUP_DIR` / `BACKUP_KEEP_DAYS` (14) / `PG_DUMP` | backup script config |

### `.env.prod` (production Compose)
`DOMAIN`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CLIENT_QR_SECRET`, `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL`, `SMS_ENABLED`, `SMS_PROVIDER`, `GEEZSMS_*`, `FCM_SERVICE_ACCOUNT_JSON`, `FCM_PROJECT_ID`. Web build arg `NEXT_PUBLIC_API_URL=https://<DOMAIN>`; web runtime `API_URL=http://backend:3001`.

### Mobile dart-defines
`API_BASE_URL` (default `https://loyalty.oneco.solutions`); optional FCM `FCM_PROJECT_ID`, `FCM_API_KEY`, `FCM_APP_ID`, `FCM_SENDER_ID`. Release builds use `--dart-define=API_BASE_URL=https://loyalty.oneco.solutions/api/v1` (see `mobile/scripts/build-release.ps1` and `docs/android-release.md`).

---

## 11. Setup & common commands

### Prerequisites
Node.js 22+ (24 recommended), npm 10+, Docker Desktop/Engine + Compose, Flutter 3.47+ (Dart 3.13+), Android Studio/Xcode for mobile.

### First-time setup
```bash
npm run setup                    # installs root + backend + web deps
cp .env.example .env             # optional compose overrides
cp backend/.env.example backend/.env
npm run db:up                    # PostgreSQL 17 on localhost:5432
npm run prisma:generate
npm run prisma:migrate -- --name init
npm run prisma:seed              # optional dev data
npm run dev                      # API :3001 + web :3000
```
Mobile:
```bash
cd mobile
flutter pub get
flutter gen-l10n
flutter run
# local API:
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:3001
```

### Root scripts (`package.json`)
| Task | Command |
| --- | --- |
| Dev API + web | `npm run dev` |
| Dev API only / web only | `npm run dev:api` / `npm run dev:web` |
| Build API + web | `npm run build` |
| Lint API + web | `npm run lint` |
| API unit tests | `npm test` |
| e2e / integration tests | `npm --prefix backend run test:e2e` / `npm --prefix backend run test:int` (need `TEST_DATABASE_URL`) |
| DB up/down/reset/logs | `npm run db:up` / `db:down` / `db:reset` / `db:logs` |
| Prisma generate/migrate/seed/studio | `npm run prisma:generate` / `prisma:migrate -- --name <name>` / `prisma:seed` / `prisma:studio` |
| DB backup | `npm run db:backup` (`node scripts/backup-db.mjs`) |
| Web API types regen | `curl http://localhost:3001/docs-json -o web/openapi/loyalty-api.json` then `npm --prefix web run api:types` |
| Flutter checks | `cd mobile && flutter analyze && flutter test` |

### Backend scripts (`backend/package.json`)
`build` (nest build), `start:dev`, `start:prod` (`node dist/main.js`), `lint` (oxlint type-aware), `test` (vitest), `test:e2e` (vitest e2e config), `test:int` (vitest int config), `prisma:generate/validate/migrate/deploy/studio`, `db:seed` (`tsx prisma/seed.ts`).

### Web scripts (`web/package.json`)
`dev`, `build`, `start`, `lint` (eslint), `typecheck` (`tsc --noEmit`), `api:types`.

---

## 12. Deployment & operations

### Local
`docker-compose.yml` runs PostgreSQL 17 (`loyalty-postgres`, volume `loyalty_pgdata`, healthcheck, TZ Addis).

### Production Compose (`docker-compose.prod.yml`)
Services: `postgres` (internal only, `postgres-data` volume, healthcheck), `backend` (Dockerfile `./backend`; entrypoint runs `prisma migrate deploy`; healthcheck hits `/api/v1/health`; `uploads` volume at `/app/uploads`), `web` (Dockerfile `./web`, build arg `NEXT_PUBLIC_API_URL`, `API_URL=http://backend:3001`), `nginx` (1.27-alpine, `deploy/nginx/templates`, Let's Encrypt volume, ports 80/443), `certbot` (renews every 12 h loop). Nginx terminates TLS and proxies `/` → web and `/api`, `/uploads` → backend using `DOMAIN`.

### First deploy runbook (README + `docs/deploy-runbook.md`)
1. Linux host 2 vCPU / 4 GB / 40 GB, Docker Engine + Compose, DNS A record, firewall 22/80/443.
2. `cp .env.prod.example .env.prod`; set `DOMAIN`, strong DB password, JWT/QR secrets, real SMS provider.
3. Issue first cert via temporary nginx `bootstrap.conf.template` + certbot webroot into `deploy/certbot/{conf,www}`.
4. `docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build`; check `ps` and `curl https://$DOMAIN/api/v1/health`.
5. Seed only fresh DB (`exec backend sh -c "SEED_PASSWORD=... npx tsx prisma/seed.ts"`).
6. Backups: dump from inside `postgres` container; schedule daily; keep offsite; rehearse restore (`pg_restore --clean --if-exists --no-owner`).
7. Updates: `git pull` + `up -d --build`; migrations auto-apply; nginx reload after cert renewal; keep volumes.
8. Schema migration on VPS: backup → build backend → explicit `prisma migrate deploy` → `up -d backend` → health check.

### Important VPS notes (`docs/deploy-runbook.md`)
- The live VPS stack uses `docker-compose.vps.yml` **only on the server** at `/opt/loyalty` (project name `loyalty`, containers `loyalty_postgres`/`loyalty_backend`/`loyalty_web`, volume `loyalty_pgdata`, network `loyalty_net`). Always run compose with `-f docker-compose.vps.yml -p loyalty --env-file .env.prod`; never substitute the repo `docker-compose.prod.yml` on that host (it would create a new postgres container and empty volume).
- Leave `redeemActivationCoins` empty on real businesses until Phase 2 is verified in production; recommended test-business values documented in `docs/deploy-runbook.md`.
- Production uses `SMS_ENABLED=true`, `SMS_PROVIDER=geezsms`; never print/commit secrets; keep GeezSMS IP allowlist unchanged.
- Never touch unrelated `/opt/bariisaa-tv` or `naik.bariisaatv.com`.
- Append-only ledger: never UPDATE/DELETE `transactions`.

### Scripts (`scripts/`)
- `backup-db.mjs` — local compressed custom-format dump to `backups/loyalty-<timestamp>.dump`, prunes older than `BACKUP_KEEP_DAYS` (14); reads `DATABASE_URL` env or `backend/.env`; `PG_DUMP` override.
- `backup-vps-loyalty.sh` — VPS daily backup install to `/usr/local/sbin/backup-loyalty.sh`, destination `/opt/loyalty/backups/loyalty-YYYYMMDD-HHMMSS.dump`, mode 600, verifies with `pg_restore --list`, atomic rename, cron sample 02:45.
- `deploy-vps.sh` — pre-deploy dump `/opt/loyalty/pre-deploy-YYYY-MM-DD-HHMM.dump`, keeps newest `KEEP_DEPLOY_DUMPS` (10).
- `prune-unclaimed-dry-run.mjs` — dry-run retention helper for unclaimed customers (see `docs/unclaimed-retention-proposal.md`).

### Backups & restore
Local `npm run db:backup`; restore with `pg_restore --clean --if-exists --no-owner --dbname "$DATABASE_URL" backups/loyalty-<timestamp>.dump`. Production dumps via compose `pg_dump -U loyalty -d loyalty -Fc`. Full backup/retention/offsite/restore drill in `docs/backup-and-restore.md`.

### CI (`.github/workflows/ci.yml`)
Triggers: push to `main`, all PRs; concurrency cancels superseded runs; Node 22, Flutter 3.47.3; test secrets in env.
- **api** job (ubuntu, postgres:17 service `loyalty_test`): `npm ci`, `prisma generate`, `lint`, `test` (unit), `build`, `prisma migrate deploy`, `test:e2e`, `test:int`.
- **web** job: `npm ci`, `lint`, `typecheck`, `build` (`NEXT_PUBLIC_API_URL=http://localhost:3001`).
- **mobile** job: Flutter action, `pub get`, `gen-l10n`, `analyze`, `test`.

---

## 13. Testing

| Suite | Command | Requirement |
| --- | --- | --- |
| Backend unit (Vitest, 32 spec files) | `npm test` / `npm --prefix backend test` | none (mocks) |
| Backend e2e (platform/pilot/transfers/health) | `npm --prefix backend run test:e2e` | `TEST_DATABASE_URL` |
| Backend integration (races, real DB) `*.int.spec.ts` | `npm --prefix backend run test:int` | `TEST_DATABASE_URL` (truncates tables — dedicated DB only) |
| Web | `npm --prefix web run build` / `lint` / `typecheck` | — |
| Mobile | `cd mobile && flutter analyze && flutter test` | — |
| Translations helper specs | `backend/translations.spec.ts`, `translations.e2e-spec.ts`, `i18n-counts.spec.ts` | — |

Backend test files cover: auth service, OTP service, businesses service, cards service, client service + discover, coin-engine (addis-time, client-qr, coin-lots, coin-math, earn, fraud, redemption), coin-rule limits, common (customer-code, pagination, phone), guards (jwt-auth, roles, tenant), customers (add-customer, frequency), health, privacy, push (firebase provider, factory, service), reports utils, sms service, admin register-customer; e2e: `backend/test/{health,pilot,platform,transfers}.e2e-spec.ts`.

Quality gates for any change: backend build + unit tests + oxlint; web tsc + eslint + build; mobile `flutter analyze` + `flutter test`; new endpoints need DTO validation, Swagger decorators, auth/tenant guards, audit log; money/ledger changes need failure + replay tests; all UI strings in every locale; no secrets/generated files committed.

---

## 14. Documentation index (`docs/` and root)

| File | Content |
| --- | --- |
| `README.md` | setup, architecture, API summary, deployment, security, privacy, backups, testing |
| `CLAUDE.md` | non-negotiable domain rules, roles, stack, backend/web/mobile/i18n conventions, quality gates, roadmap |
| `DEPLOY_COMMANDS.md` | copy-paste VPS deployment commands |
| `docs/README.md` | doc index |
| `docs/admin-pages.md` | every Super Admin portal page in detail |
| `docs/owner-pages.md` | every Owner portal page in detail |
| `docs/client-detail.md` | client mobile experience screen by screen |
| `docs/guides/super-admin.md`, `owner.md`, `staff.md`, `client.md` | per-role guides with Afaan Oromoo summary |
| `docs/deploy-runbook.md` | VPS runbook, compose-file warning, pre-checks, backup, migrations, rollback |
| `docs/backup-and-restore.md` | daily backup, retention, offsite, restore drill |
| `docs/android-release.md` | keystore setup, signing, APK/AAB build, Play checklist |
| `docs/fcm.md` | push notification wiring (VPS, dart-defines, SMS fallback, readiness) |
| `docs/pilot-checklist.md` | launch, monitoring, Sentry, weekly metrics |
| `docs/checklists/mobile-device-test.md` | real-device camera/torch/haptics/offline test |
| `docs/checklists/geezsms-test.md` | live GeezSMS delivery test |
| `docs/checklists/translations-am-om.csv` | en/am/om strings for native review |
| `docs/unclaimed-retention-proposal.md` | retention proposal for unclaimed accounts |
| `docs/plans/*.md` | PR plans: auth-session-hardening, ledger-soft-delete |
| `backend/docs/SUPER_ADMIN-role.md` | Super Admin role notes |

---

## 15. Known limitations / caveats (from README and code review)

- Flutter app has not been verified on a physical device in this environment: camera scanner, haptics, screen brightness and offline sync verified by unit tests + `flutter analyze`, pending field run.
- Production Compose stack and Nginx TLS flow documented and YAML-validated but not executed on this machine (no Docker available here).
- Amharic (`am`), Afaan Oromoo (`om`) and Somali (`so`) translations are drafts pending native-speaker review; Flutter has no Material translations for `om`/`so` (fallback delegates keep framework chrome English).
- SMS defaults to console provider until GeezSMS is configured; push optional (FCM credentials). GeezSMS requires whitelisted server IP.
- Staff invite links and customer-facing web pages are not built; owner fraud review happens in the Super Admin console (though fraud flags are API-resolvable).
- Open design question: `redemptions.code` stored raw vs hashed.
- `POST /sms/ingest` is WIP: route-level role restriction still TODO; currently processes ADJUST ledger rows directly (`sms_auto`) outside the coin engine's normal serializable/safe path — review before enabling in production.
- Customer analytics language breakdown counts EN/OM/AM only (not SO) in its current loop.
- Some older README/doc statements lag behind code: e.g. number of tables (now 18 including `translations`), customer auth (now OTP-only primary; staff/owner/admin password), Somali locale, physical cards, transfers, admin customers/owners management, translations admin (subscriptions page removed from web nav).
- Git working tree may contain uncommitted WIP changes (e.g. translation migration/import helpers, deploy script/runbook edits, locale updates) — check `git status` before deploying.

---

## 16. Roadmap status (`CLAUDE.md`)

1. ✅ Auth: phone + OTP / password, JWT + rotating refresh, role/tenant guards, rate limits, audit on login.
2. ✅ Super Admin business approval + audit foundation.
3. ✅ Business profile, coin rule, service catalog (incl. image upload).
4. ✅ Staff onboarding + single-business binding.
5. ✅ Client join + wallet + ledger reads.
6. ✅ Earn flow (QR scan → amount → ledger) — `src/coin-engine`.
7. ✅ Redeem flow (5-min single-use code → atomic deduction) — `src/coin-engine`.
8. ✅ Owner reports, campaigns, fraud flags, subscriptions, broadcast, Super Admin + Owner web portals.
9. ⏳ Native-speaker translation review; launch hardening. Additional post-roadmap work done: physical cards, transfers, join bonus, activation thresholds, customer codes, unclaimed/OTP-only customers, phone redemption, Somali locale, translation admin, app lock, analytics/filters, logo on cards.

---

## 17. Quick troubleshooting reference

- `docker: command not found` → install Docker Desktop or point `DATABASE_URL` at an existing PostgreSQL 17/18 (role needs `CREATEDB` for Prisma shadow DB).
- Port 5432 in use → set `POSTGRES_PORT=5433` in root `.env` and update `DATABASE_URL`.
- `Cannot find module .../generated/prisma` → `npm run prisma:generate`.
- Prisma `P3014` (shadow DB) → `ALTER ROLE loyalty CREATEDB;` or set `shadowDatabaseUrl` in `backend/prisma.config.ts`.
- Web root 404/no locale → run Next dev server from `web/` (`proxy.ts` redirects `/` → `/en`).
- Amharic glyph issues → install Noto Sans Ethiopic (system font stack).
- GeezSMS `403 Unauthorized IP` → verify from whitelisted production host; never edit IP whitelist yourself.
- After `db:reset`, rerun migrate + seed.

---

## 18. Owner Mobile App & WAFA Smart Payment Rewards (added)

The existing Flutter app now also hosts an **OWNER** shell (`/owner/*`) alongside client and staff modes; see [`docs/owner-mobile-app.md`](./docs/owner-mobile-app.md) for the complete guide.

- **Owner mobile features**: email+password owner login, `/me` owned-business selection/switcher, 5-tab shell (Home, Payments, Customers, Reports, More), dashboard with charts and live stats, customer analytics/detail/actions, staff management, coin-rule editor with calculator, services (+image upload), campaigns, physical cards, transactions, reports (CSV copy), business profile, subscription, notifications, settings (en/am/om/so, theme), local payment monitoring settings. Route guard ensures non-owners cannot access `/owner/*`.
- **Smart Payment Rewards**: Android native `SmsReceiver` + `wafa/sms` MethodChannel, explicit permission flow, bounded queue, OTP/PIN filtering, Dart provider registry with parsers for 15 providers (Telebirr, CBE, Awash, Dashen, BoA, Wegagen, Zemen, Hibret, Bunna, Berhan, Cooperative Bank of Oromia, Enat, Ahadu, Coopay, Siinqee), exact decimal amounts, normalized phones/references, local parser fixtures/tests, Payment Inbox/Details/Settings screens, customer matching (phone only automatic; manual match/register), verification pipeline.
- **Backend**: new `payments` module + `payment_transactions` table/migration `20261228000000_add_payment_transactions`; endpoints under `/api/v1/businesses/:businessId/payments` (`providers`, `summary`, list/ingest, `:id`, `match`, `verify`, `process`, `ignore`), OWNER-only + tenant-checked, server-side verification, stable idempotency keys via provider reference, duplicate detection, serializable idempotent reward through the shared coin-rule math and append-only `EARN` ledger row, in-transaction audits, 7-day raw SMS retention cron. Legacy `POST /sms/ingest` hardened and routed through the same payment pipeline.
- **New docs**: `docs/owner-mobile-app.md` (API contract, provider matrix, Android policy notes, testing, limitations, changed-file list).
- **Tests added**: backend `payment-utils.spec.ts` (10 tests) + `test/payments.e2e-spec.ts` (real-DB, skipped without `TEST_DATABASE_URL`); mobile `payment_parser_test.dart` (103 tests), `owner_models_test.dart` (5), `app_owner_test.dart` (3). `flutter analyze` clean (no issues); `flutter test` passes all 186 tests (existing + new). `npm --prefix backend run build` passes and the new payment unit tests pass. Existing backend failures in `add-customer.spec.ts` (live-DB UUID fixture) and `i18n-counts.spec.ts` (WIP translation count) are pre-existing and unrelated.

---

*Generated from a direct review of the repository source (schema, controllers, services, web/mobile routes, configs, CI and docs).*
