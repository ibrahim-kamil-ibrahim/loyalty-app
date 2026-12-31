# WAFA Owner Mobile App — Implementation & Technical Guide

This document describes the Owner mobile experience added inside the existing
Flutter app (`mobile/`) and the backend support added for **WAFA Smart Payment
Rewards**. It is part of the existing WAFA Platform: the same Flutter binary
now hosts three role shells — **client**, **staff**, and **owner** — selected
from the authenticated user's role returned by `/me`.

---

## 1. What was built

### Mobile (`mobile/lib/features/owner/`)

- Owner email + password sign-in through the existing `POST /api/v1/auth/login`
  (role checked client-side and re-checked by the API on every request).
- Owner role routing in `core/router/app_router.dart`:
  - `/owner/login` is public; signed-in owners are always redirected into
    `/owner/home`; non-owners can never open `/owner/*`.
  - The existing client and staff shells and tests are unchanged.
- Business loading from `/me` (`ownedBusinesses`), auto-select for one business,
  persisted active selection (`PrefsKeys.ownerActiveBusinessId`), and a
  top-bar business switcher when an owner has multiple businesses. Every
  API call uses the active business id and the backend `TenantGuard` +
  `TenancyService` re-checks ownership.
- Five-tab owner shell (`OwnerShell`): **Home, Payments, Customers, Reports,
  More** using Material 3 `NavigationBar` with the existing WAFA purple design
  system (`AppPalette`, `AppGradients`, `AppRadius`).
- Screens (all wired to real API endpoints):
  - Dashboard: live stats (customers, active wallets, coins issued/redeemed,
    revenue influenced, today's transactions), period selector
    (daily/weekly/monthly), coins issued vs redeemed chart, customer activity
    chart, top services, recent transactions, and the Smart Payment Rewards
    status card.
  - Payment Inbox with tabs (All / Verified / Pending / Unmatched / Failed /
    Duplicate / Ignored), search, provider filter, pull-to-refresh, pagination,
    summary strip, and status-coloured payment cards.
  - Payment Details: amount, provider, reference, customer, timestamps,
    verification/match/reward badges, processing history, and
    status-dependent actions (Match Customer, Register Customer, Verify,
    Process Reward / Retry Safe Processing, Ignore, View Customer Wallet).
  - Payment Settings: explicit permission explanation + enable/disable
    monitoring, permission status, last detection/sync, drain-now action,
    provider list (implemented status, parser version, enable/disable, last
    parse, local parser test), auto-process / manual-review / notification
    preview preferences, recent detection events, security notice.
  - Customers: list with search, filters (wallet status, claimed/unclaimed,
    sort), analytics strip, add customer by phone, cursor page from API;
    customer detail with balance/activation progress, earned/redeemed totals,
    transaction history, activate wallet (required reason), SMS opt-out
    toggle.
  - Reports: period selector, totals, charts, bucket table, top services,
    payment reward performance, and Copy CSV export (clipboard).
  - More menu: Staff, Coin Rules, Services, Campaigns, Cards, Transactions,
    Business Profile, Subscription, Payment Settings, Notifications, Settings.
  - Staff: list, add (temp password shown once), activate/deactivate, reset
    password.
  - Coin Rules: view + editor with all existing rule fields, live calculator
    preview (backend remains authoritative), validation and delete.
  - Services: list, create/edit (price, stock, status, image URL), image
    upload via `image_picker` + multipart, delete.
  - Campaigns: list, create/edit, presets (Double coins, Birthday bonus),
    date pickers, status, delete.
  - Physical Cards: list, assign to customer (phone, name, amount), edit
    loaded amount (backend appends ADJUST ledger row), enable/disable.
  - Transactions: type filters, date range, list, Copy CSV export.
  - Business Profile: name, category, city, address, description, logo URL,
    Customer ID prefix.
  - Subscription: current plan card and history.
  - Notifications: owner notification center from local detection events and
    live pending/unmatched payments.
  - Settings: account, 4 languages (English, አማርኛ, Afaan Oromoo, Somali),
    theme mode, payment settings shortcut, sign out.
- Localization: ~307 new `owner*` keys added to all four ARB files
  (`app_en.arb`, `app_am.arb`, `app_om.arb`, `app_so.arb`); `flutter gen-l10n`
  regenerated. Translations are drafts pending native-speaker review.
- Reused infrastructure: `dioProvider` + `AuthInterceptor` (single-flight
  refresh), `SessionManager`/secure token storage, `AuthRepository`,
  `sharedPreferencesProvider`, `AppPalette`/themes, `AsyncView`/`ErrorView`,
  `local_auth` app lock, FCM push registration.

### Smart Payment Rewards (Android)

- Provider-adapter architecture in
  `mobile/lib/features/owner/domain/payment_providers.dart`:
  - `PaymentProviderRegistry`
  - `PaymentSmsParser` / `BasePaymentParser`
  - `TelebirrPaymentParser`, `CbePaymentParser`, `AwashPaymentParser`,
    `DashenPaymentParser`, and `ConfiguredBankParser` instances for
    BoA, Wegagen, Zemen, Hibret, Bunna, Berhan, Cooperative Bank of Oromia,
    Enat, Ahadu, Coopay, Siinqee.
  - Each provider has its own id, sender aliases, parser version and tests.
  - Unknown senders return `UNRECOGNIZED`; debit/failed/reversed/OTP messages
    are ignored; missing reference parses but is marked
    `referenceMissing` and is **never auto-rewarded**.
  - Amounts are exact decimal strings (never doubles). Phones are normalized
    to E.164 (`+2517…` / `+2519…`). References are uppercased and validated.
- Normalized immutable models in
  `mobile/lib/features/owner/domain/payment_models.dart`:
  `PaymentSms`, `ParsedPayment`, `PaymentParseResult`, `PaymentProviderInfo`,
  `PaymentItem`, `PaymentSummary`, `PaymentProcessingSettings`,
  `PaymentMonitoringStatus`.
- Android implementation:
  - `SmsReceiver.kt`: manifest-registered `SMS_RECEIVED` receiver that is a
    complete no-op until the owner enables monitoring; filters OTP/password/PIN
    and non-payment senders/contents natively; queues at most 50
    sender/body/receivedAt entries in app-private prefs.
  - `MainActivity.kt`: `wafa/sms` MethodChannel:
    `permissionStatus`, `requestPermission`, `setMonitoringEnabled`,
    `getPendingMessages`, `clearPendingMessages`, `openAppSettings`.
  - Runtime permission `RECEIVE_SMS` is requested only after the owner confirms
    the explanation dialog in Payment Settings.
  - `AndroidManifest.xml`: adds `RECEIVE_SMS` and optional telephony feature
    (`required=false`); the receiver is registered with `SMS_RECEIVED`.
- Dart orchestration in
  `owner_payment_controller.dart`:
  - Loads/persists settings & last sync/detection timestamps in shared prefs.
  - `OwnerShell` drains queued SMS on start and on app resume
    (`AppLifecycleListener`).
  - Native queue is cleared immediately after reading; raw SMS bodies are
    never persisted by Dart and are **not sent** to the backend by default.
  - Parsed credit payments are uploaded to the backend outcome endpoint;
    duplicates are detected by the backend's stable idempotency key.
  - Settings default to safe manual review; auto-process is opt-in and only
    applied to verified payments with a matched customer and a reference.
- Payment settings test button runs a parser locally against a sample fixture
  with no network call.
- The parser also extracts labelled receiver name/account fields and an opaque
  `https://` receipt URL from the SMS when present. The app **never opens or
  fetches** that link; only the backend may verify an allowlisted official link.
  Masked receiver accounts alone are only hints and never verify a payment.

### Backend (`backend/src/payments/`, migrations
`20261228000000_add_payment_transactions`,
`20261229010000_add_learned_payer_name_matching` and
`20261229020000_add_payer_account_masked`)

New `payment_transactions`, `payment_settings` and `payment_payer_aliases`
tables + enums:
`PaymentStatus` (`PENDING`, `PENDING_CUSTOMER_MATCH`, `VERIFIED`, `REWARDED`,
`REVERSED`, `FAILED`, `DUPLICATE`, `IGNORED`), `PaymentVerificationStatus`
(`UNVERIFIED`, `VERIFIED`, `REJECTED`), `PaymentMatchStatus` (`UNMATCHED`,
`MATCHED`, `MANUAL`, `LEARNED_NAME`), `PaymentRewardStatus` (`NOT_AWARDED`,
`AWARDED`, `REVERSED`, `FAILED`), `PaymentPayerAliasStatus`
(`ACTIVE`, `AMBIGUOUS`). `payment_transactions.sms_fingerprint` is a unique
per-business/provider SHA-256 hash for reference-less SMS.

### Learned CBE payer-name matching

- When the owner manually verifies **and** matches a CBE payment to a customer,
  the backend stores `(businessId, providerId, normalizedFullPayerName) ->
  customerId` in `payment_payer_aliases`. Invalid names (`account`, masked
  accounts, single words, digits) are never learned.
- A later **reference-less** CBE payment is auto-verified, auto-matched
  (`matchStatus = LEARNED_NAME`) and rewarded only when all are true:
  senderId is the official `CBE` id; payer name normalizes to a real full name;
  the new payment is rechecked against **every customer who has joined this
  business** (wallet holders) by normalized full name plus the saved alias, and
  exactly one active customer matches; amount <= business setting
  `maxNameMatchAmountEtb` (default `1000.00`); the phone sent a 64-char SHA-256
  `smsFingerprint`, `smsDistinctive = true` (timestamp/balance/unique code
  present), and the fingerprint is not a duplicate; auto-process is enabled.
- If two or more joined customers share the normalized name (including a
  customer added after the alias was learned), the payment stays `PENDING`
  with `PAYER_ALIAS_AMBIGUOUS` for the owner to choose manually.
- When the SMS contains masked payer account digits (for example
  `1*******9123`), they are stored on the alias and payment. If the incoming
  payment's masked digits differ from the alias's stored digits, it stays
  `PENDING` with `PAYER_ACCOUNT_MISMATCH`.
- Any failed rule keeps the payment `PENDING` / `UNVERIFIED` with a clear
  `failureReason` (`PAYER_ALIAS_NOT_FOUND`, `PAYER_ALIAS_AMBIGUOUS`,
  `UNOFFICIAL_CBE_SENDER`, `NAME_MATCH_AMOUNT_LIMIT_EXCEEDED`,
  `PAYER_NAME_NOT_FULL`, `SMS_NOT_DISTINCTIVE`, `MISSING_SMS_FINGERPRINT`,
  `AUTO_PROCESS_DISABLED`, etc.).
- Matching the same normalized name to a different customer marks the alias
  `AMBIGUOUS` with `customerId = null`; ambiguous aliases never auto-match
  until the owner removes them.
- Mobile builds the fingerprint from SHA-256(normalized sender + normalized SMS
  body) in `domain/payment_fingerprint.dart`; only the hash is uploaded and
  stored in the outbox, never the raw SMS body.
- Rewards can be reversed by the owner with a required reason: a negative
  `ADJUST` ledger row (`referenceId = payment-reversal:<paymentId>`), wallet
  decrement, payment `REVERSED/REVERSED`, and in-transaction audits
  (`payment.reward_reversed`, `coins.reversed`). Repeating the reversal is
  idempotent; `transactions` is never updated or deleted.

## 2. API contract for Smart Payment Rewards

All routes are `/api/v1/businesses/:businessId/payments`, OWNER-only, and
tenant-checked by `TenantGuard` and `TenancyService.assertBusinessAccess`.
Errors use the standard WAFA envelope (`code`, `message`, `requestId`).

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/providers` | Implemented provider registry (id, name, kind, senderAliases, supported). |
| GET | `/summary` | Today's detected/verified, pending review, unmatched, coins awarded today (Addis day), last sync. |
| GET | `/settings` | Owner-configurable name-match limit: `{ maxNameMatchAmountEtb }`. |
| PATCH | `/settings` | Update `{ maxNameMatchAmountEtb }` (audited). |
| GET | `/payer-aliases` | List learned payer-name aliases (`ACTIVE` / `AMBIGUOUS`) with customer mapping. |
| DELETE | `/payer-aliases/:aliasId` | Remove a learned alias (audited). |
| GET | `/` | Cursor-paginated inbox. Query: `tab` (`VERIFIED`/`PENDING`/`UNMATCHED`/`FAILED`/`DUPLICATE`/`IGNORED`), `status`, `providerId`, `search`, `from`, `to`, `cursor`, `limit`. |
| POST | `/` | Ingest a structured payment notification detected by the app. Body: `providerId`, `senderId`, `transactionRef?`, `amountEtb` (exact decimal), `transactionAt`, `receivedAt?`, `customerPhone?`, `customerName?`, `payerAccountMasked?`, `receiverName?`, `receiverAccount?`, `receiptUrl?`, `merchantInfo?`, `direction?` (must be `CREDIT` when supplied; omitted legacy payloads default to `CREDIT`), `statusHint?` (must be `SUCCESS` when supplied; omitted legacy payloads default to `SUCCESS`), `clientKey?`, `smsFingerprint?` (64-hex SHA-256, no-ref only), `smsDistinctive?`, `parserVersion?`, `autoProcess?`. Response: `{ payment, duplicate, rewardCoins, rewardError }`; payment includes `autoMatchedByName` and `payerAliasId`. |
| GET | `/:paymentId` | Payment detail (never returns raw SMS text). |
| POST | `/:paymentId/match` | Manual customer match (`customerId` or `phone`); customer must be a CLIENT with a wallet at this business. Learns a verified manual-match alias when the payer name is valid. |
| POST | `/:paymentId/verify` | Owner manual verification decision `{ approved, note? }` (audited). Learns an alias if already manually matched. |
| POST | `/:paymentId/process` | Idempotently award coins using the business's active coin rule; returns `{ payment, coinsAwarded, balanceAfter, alreadyRewarded }`. |
| POST | `/:paymentId/ignore` | `{ reason }` (3–300 chars), audited. |
| POST | `/:paymentId/reverse` | Reverse a rewarded payment `{ reason }` with an append-only `ADJUST` ledger row and audit trail; idempotent. |

### Processing rules (server-authoritative)

1. Provider id must be in `PAYMENT_PROVIDERS`; otherwise
   `422 UNSUPPORTED_PAYMENT_PROVIDER`.
2. Only incoming `CREDIT` + `SUCCESS` notifications are accepted
   (`PAYMENT_NOT_CREDIT` / `PAYMENT_NOT_SUCCESSFUL` for explicit debit, failed,
   reversed or pending cues). Older app builds that omit either field are
   accepted with `legacyPayload: true`, stored `PENDING` + `UNVERIFIED` with
   `LEGACY_PAYLOAD_OWNER_REVIEW`, and never auto-rewarded; their queued outbox
   uploads are therefore acknowledged and not dropped. Debit, failed and
   reversed messages are never rewardable.
3. A sender id must contain a trusted alias for that provider; otherwise the
   payment is stored `UNVERIFIED` (`UNTRUSTED_SENDER`) for manual review.
3a. Receiver evidence must match an active registered receiving account/name
   for that business and provider. A full normalized account match or exact
   normalized receiver-name match is strong; a masked/last-4 match is only a
   hint. A mismatch (`RECEIVER_ACCOUNT_MISMATCH`, `RECEIVER_NAME_MISMATCH`)
   blocks auto-reward; missing/unconfigured receiver data stays pending.
   The parser may read a non-generic `Dear <name>` greeting as `receiverName`
   (generic greetings like Customer/Cashier are ignored), and the server still
   requires an exact match to a registered business name.
3b. Scan/SMS reconciliation cross-checks provider, reference, amount and
   party evidence with no time limit between SMS and scan as well as
   receiver, customer and staff-earn conflicts. Date-only SMS (for example
   ZamZam) send `transactionDate` + `transactionTimeUnknown=true`; the server
   compares the Addis calendar date only and holds for owner review with
   `TIME_UNKNOWN_OWNER_REVIEW` instead of inventing 00:00. A `by <name>` sender
   hint matching the business name itself stays pending with
   `BUSINESS_NAME_PAYER_NOT_CUSTOMER` and is never used as a customer match.
3c. Official receipt links found in SMS are fetched **by the backend only**.
   Hosts/ports must be explicitly confirmed and enabled; production ships no
   enabled hosts or page parsers until real anonymized receipt samples are
   approved. The verifier requires HTTPS, no userinfo/IP literals, exact
   host:port allowlist, public resolved addresses pinned for the connection,
   TLS verification on, no redirects, timeout, size/content-type checks and
   rate limits. Fetch/parse failure (`RECEIPT_*`) stays pending and never
   verified. Raw receipt URLs/page bodies are not logged or persisted; only
   host, URL hash and outcome metadata are stored.
4. A missing/invalid reference is stored `UNVERIFIED`
   (`MISSING_TRANSACTION_REFERENCE`) unless the learned CBE payer-name rules
   pass (see above); otherwise it stays manual review and is never auto-rewarded.
5. Stable idempotency key: `pay:<provider>:<REF>`, else
   `pay:<provider>:fp:<smsFingerprint>`, else
   `pay:<provider>:key:<clientKey>` when no reference/fingerprint exists.
6. Duplicate provider reference creates a `DUPLICATE` row linked via
   `duplicateOfId`; duplicate SMS fingerprint returns the original payment as
   `duplicate: true`. Neither awards coins twice. Repeated `process` calls
   return the original result (`alreadyRewarded: true`).
7. Customer auto-matching uses an exact normalized customer phone that belongs
   to an active CLIENT with a wallet at the business. For reference-less CBE
   SMS only, a learned full payer-name alias may auto-match when all gates pass;
   single-name guessing and generic names are never used.
8. Reward processing runs in a `Serializable` transaction with up to 3 retries:
   re-reads payment, checks verification + match, reads active coin rule and
   best active `MULTIPLIER` campaign, calls the shared `evaluateEarn()`
   (min purchase, caps, wallet cap, daily limit), upserts the wallet balance
   and `activatedAt`, appends one `EARN` ledger row with
   `referenceId = payment:<id>` and `idempotencyKey = payment-reward:<id>`,
   updates payment to `REWARDED/AWARDED`, and writes in-transaction audit rows
   (`payment.rewarded`, `coins.earned`).
9. Coins are always calculated by the backend; the mobile app never computes
   authoritative coins and never writes wallet balances/ledger entries.
10. Raw SMS retention: optional `raw_sms` text is cleared after 7 days by a
    daily cron (`PaymentsService.purgeExpiredRawSms`, 04:00 Addis). The API
    only reports `hasRawSms`.

### Legacy `POST /api/v1/sms/ingest` hardening

- Now requires `@Roles(OWNER, STAFF)` + tenant access.
- Sender must be allowlisted (`PAYMENT_SMS_SENDERS`) and map to a supported
  provider alias.
- Contains no direct ledger/wallet writes: it routes through
  `PaymentsService.ingest(...)` with `autoProcess: true`, so coin math,
  idempotency, audit and append-only ledger rules are identical to the mobile
  path. The old parser no longer invents a random UUID reference.

## 3. Security and privacy guarantees

- Token storage remains `flutter_secure_storage` via `SessionManager`; only
  non-sensitive preferences (active business id, payment settings, event
  summaries) live in shared preferences.
- Owner role is verified after login; non-owner accounts are rejected on the
  owner sign-in screen and redirected by the router.
- Every owner API call is scoped to the active business id; the backend
  enforces role + tenancy again.
- No OTP/password/PIN SMS processing (native and Dart filters); unknown
  senders/formats are not guessed.
- SMS permission is requested only after an explicit explanation dialog; denial
  is handled, and monitoring can be disabled at any time (clears queued SMS).
- Raw SMS is never stored indefinitely: native queue is bounded and cleared on
  drain; backend `raw_sms` is purged after 7 days; mobile doesn't upload it.
- Duplicate payments cannot award coins twice (DB unique idempotency key +
  payment process idempotency + conditional reward status).
- Ledger remains append-only; no code path updates or deletes `transactions`.
- Owner actions on payments are audit-logged (`payment.detected`,
  `payment.duplicate_detected`, `payment.customer_matched`, `payment.verified`,
  `payment.rejected`, `payment.ignored`, `payment.rewarded`,
  `payment.reward_failed`, `payment.reward_reversed`, `coins.reversed`,
  `payment.payer_alias_learned`, `payment.payer_alias_ambiguous`,
  `payment.payer_alias_removed`, `payment.settings_updated`).
- Important: SMS sender IDs can be spoofed. SMS parsing is treated as a
  detection signal, not cryptographic proof. Official receipt-link parsing and
  future bank APIs/webhooks are stronger sources, but a failed/unreadable or
  unmatched receipt stays pending for owner review. Manual review is always the
  safe default for uncertain payments.

## 4. Android SMS integration & distribution policy

Implementation: `RECEIVE_SMS` runtime permission + `SMS_RECEIVED` broadcast
receiver (`SmsReceiver.kt`).

**Google Play policy note:** `RECEIVE_SMS` is a restricted permission. A Play
release using it requires a declared core-use justification and may be
rejected if the core functionality can be achieved another way. Before public
Play distribution, either:

1. Obtain Play approval for the payment-detection core use (SMS is genuinely
   core to Smart Payment Rewards), or
2. Ship via a managed/enterprise or direct APK channel, or
3. Switch to an alternative integration path: official bank/wallet merchant
   APIs/webhooks, or a notification-listener based path with explicit consent.
   The provider registry/backend pipeline is independent of the SMS transport,
   so alternative sources can feed the same `/payments` ingest API.

Do not promise continuous background monitoring until tested on real Android
devices across OEM battery-optimisation modes. The receiver only runs while
monitoring is enabled; OEMs may restrict background delivery. The app drains
queued messages whenever it is resumed.

## 5. Provider support matrix

| Provider id | Name | Kind | Parser version | Fixture tests |
| --- | --- | --- | --- | --- |
| `telebirr` | Telebirr | wallet | `telebirr-1` | ✅ |
| `ebirr` | EBirr | wallet | `ebirr-2` | ✅ |
| `cbe` | Commercial Bank of Ethiopia | bank | `cbe-1` | ✅ |
| `awash` | Awash Bank | bank | `awash-1` | ✅ |
| `dashen` | Dashen Bank | bank | `dashen-1` | ✅ |
| `boa` | Bank of Abyssinia | bank | `boa-1` | ✅ |
| `wegagen` | Wegagen Bank | bank | `wegagen-1` | ✅ |
| `zemen` | Zemen Bank | bank | `zemen-1` | ✅ |
| `hibret` | Hibret Bank | bank | `hibret-1` | ✅ |
| `bunna` | Bunna Bank | bank | `bunna-1` | ✅ |
| `berhan` | Berhan Bank | bank | `berhan-1` | ✅ |
| `coop_oromia` | Cooperative Bank of Oromia | bank | `coop-oromia-1` | ✅ |
| `enat` | Enat Bank | bank | `enat-1` | ✅ |
| `ahadu` | Ahadu Bank | bank | `ahadu-1` | ✅ |
| `coopay` | Coopay | wallet | `coopay-1` | ✅ |
| `siinqee` | Siinqee | wallet | `siinqee-1` | ✅ |

**Unsupported providers:** every Ethiopian bank/wallet not listed above
(including "other Ethiopian banks" in general) returns
`UNSUPPORTED_PAYMENT_PROVIDER` and is not claimed as supported. New providers
are added by implementing a `PaymentSmsParser`, registering it in
`buildDefaultPaymentParsers()`, adding the server registry entry and adding
fixtures/tests.

**Caveat:** fixtures are synthetic representations of common provider message
patterns and pass parser tests. Real provider SMS wording can vary by account
type, language, or provider updates. Validate samples from authorized test
devices/providers before enabling a provider for production rewards; the app's
per-provider enable switch and manual review default exist for this reason.

### EBirr flexible SMS parser (`ebirr-2`)

The EBirr parser exists on both mobile (`domain/ebirr_sms_parser.dart`) and
backend (`payments/ebirr-sms-parser.ts`). It is layered into normalization,
classification, per-field extractors, an ordered template registry and
confidence scoring. Supported classifications are `INCOMING_PAYMENT`,
`OUTGOING_PAYMENT`, `PAYMENT_REVERSAL`, `PAYMENT_FAILED` and `UNKNOWN`; only
`INCOMING_PAYMENT` can enter verification/rewards.

Supported template ids:
- `ebirr-kaafi-ref-confirmed-v1` — baseline `[–EBIRR-KAAFI–] Ref:... Confirmed. ETB5 Received from <name> (<phone>), Date: ...`.
- `ebirr-credited-account-v1` — credited/deposited to an EBirr account (optionally with receiver name/account).
- `ebirr-received-from-v1` — "You have received ... from ..." / "Birr received from" wording.
- `ebirr-generic-incoming-v1` — other explicit incoming credit wording with an amount.
- `ebirr-outgoing-transfer-v1`, `ebirr-payment-reversal-v1`, `ebirr-payment-failed-v1` — blocked from rewards.
- `ebirr-unknown-v1` — unknown/ambiguous messages; routed to review only.

Handled variations: upper/lower case, Unicode dashes, whitespace/punctuation,
`ETB5` / `ETB 5` / `5.00 Birr` / `5,50 Birr` / `1,000.00`, balance/fee amount
exclusion, phone formats `+2519...`, `09...`, `9...`, `251...` and spaced
groups, reference labels `Ref`, `Reference`, `Transaction ID`, `Transaction
No`, `RRN`, and date formats `dd/mm/yy[yy]`, ISO date/time, `Dec 30, 2026`,
`30 Dec 2026` with optional 12-hour AM/PM, interpreted as Addis Ababa local
time. Date-only messages never invent a time; invalid dates, missing dates and
missing amounts are held/rejected to manual review. Missing transaction references are accepted
only as pending manual review and never auto-rewarded. Missing receiver
information is never fabricated from sender data.

Verification rules specific to EBirr:
- Trusted sender alias (`ebirr`, `e-birr`, `kaafi`) is required; the server
  independently rejects non-incoming classifications with
  `SMS_NOT_INCOMING_PAYMENT`.
- Parser template/confidence/classification/currency are stored in payment
  metadata and returned on payment responses. EBirr confidence below `0.75`
  is held with `LOW_PARSER_CONFIDENCE`.
- Receiver name/account must match an active registered receiving account for
  the business/provider: missing evidence → `RECEIVER_NOT_IDENTIFIED`; mismatch
  → `RECEIVER_ACCOUNT_MISMATCH` / `RECEIVER_NAME_MISMATCH`; masked account
  matches are hints only; exact registered account/name evidence is required.
- Duplicate references and duplicate rewards stay blocked by deterministic
  idempotency keys/unique constraints.
- Receipt links are extracted as opaque strings only, never fetched; the
  existing receipt-host allowlist remains disabled.
- Unknown/ambiguous SMS is queued server-side (`payment_sms_reviews`, migration
  `20261230180000_add_payment_sms_reviews`) via
  `POST /businesses/:id/payments/sms-reviews`; owners can list pending items
  (`GET .../sms-reviews?status=PENDING`) and mark them `REVIEWED`/`IGNORED`
  (`PATCH .../sms-reviews/:reviewId`). Queueing never creates a payment or
  reward and always records an audit entry. The mobile Payment Settings screen
  exposes the pending queue section.
- Manual owner verification, customer match/registration for wallet-less
  customers, and append-only reward processing remain unchanged.

## 6. Testing

```bash
# Mobile
cd mobile
flutter gen-l10n
flutter analyze
flutter test
```

New mobile tests:
- `test/payment_parser_test.dart` — registry, provider parsers (successful
  credit, outgoing/debit, failed, reversal, missing reference, malformed),
  Telebirr formats, amount/phone formats, OTP/PIN safety, duplicate stability,
  zero/missing amount, "SUCCESS" not a reference, receiver/receipt URL fields.
- `test/payment_real_sms_fixtures_test.dart` — anonymized real Telebirr,
  Awash, Dashen and ZamZam SMS fixtures covering Addis→UTC times, date-only
  unknown-time flagging, reference extraction, Dashen manual review, `Dear`
  receiver-name extraction, receiver account extraction, `by <name>` sender
  hint and receipt link selection (not the onelink.to URL).
- `test/ebirr_sms_parser_test.dart` — EBirr baseline and alternate templates,
  amounts, phones, dates, receiver extraction, missing reference/receiver,
  outgoing/reversal/failed/unknown/misleading cases and receipt URLs.
- `test/owner_models_test.dart` — AppUser owned businesses parsing, business
  selection persistence, ETB/Addis formatting, customer/report/payment DTO
  mapping.
- `test/app_owner_test.dart` — client→owner login link, owner email
  validation, signed-in owner routed to owner shell with bottom tabs and Smart
  Payment Rewards card (existing client/staff tests continue to pass).

Backend:

```bash
cd backend
npm run build
npm run lint
npm run test -- src/payments/payment-utils.spec.ts
# end-to-end (needs TEST_DATABASE_URL; skipped otherwise):
npm run test:e2e -- test/payments.e2e-spec.ts
```

New backend tests:
- `src/payments/ebirr-sms-parser.spec.ts` - 34 EBirr parser cases across
  templates, classifications, formatting, dates, phones, references, receiver
  evidence, duplicates/missing fields and malicious/misleading inputs.
- `src/payments/payment-utils.spec.ts` - provider registry, sender trust,
  exact amount/ref/phone validation, deterministic idempotency keys, receiver
  matching (strong full account/name match, masked hint, mismatch, missing),
  verification decisions (unsupported provider, non-credit, failed, untrusted
  sender, missing reference).
- `src/payments/receipt-link-verifier.spec.ts` - allowlist/disabled defaults,
  URL validation, fake domain, userinfo/IP literals, private/loopback/mapped
  IP/DNS reject, redirect blocking, timeout, size/content-type checks,
  unreadable pages, missing parser, rate limit and no raw URL in results.
- `test/payments.e2e-spec.ts` — real-DB flow: invalid provider/non-credit
  rejection, tenant isolation (403), verified+rewarded payment with server coin
  math, duplicate SMS protection, idempotent process replay, untrusted/missing
  reference manual review, unmatched → add customer → manual match → reward,
  no name-only auto-match, manual verify/ignore + audit, concurrent duplicate
  processing with append-only ledger check, summary and tab filtering.

Note: two pre-existing backend unit test files fail in this local environment
without/with a local DB mismatch (`src/customers/add-customer.spec.ts` —
integration spec using non-UUID test owner on a live DB; and
`i18n-counts.spec.ts` — WIP translation count spec). They are unrelated to the
owner app / payments changes. All other backend unit tests (including the new
payment tests) pass.

## 7. Android build & device testing

Build (release requires signing setup from `docs/android-release.md`):

```powershell
cd mobile
flutter pub get
flutter gen-l10n
flutter build apk --release `
  --dart-define=API_BASE_URL=https://loyalty.oneco.solutions
# or use mobile/scripts/build-release.ps1
```

Local API run on Android emulator:

```bash
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:3001
```

Device checklist for Smart Payment Rewards:
1. Sign in as an owner; confirm business auto-selection and switcher.
2. Open More → Payment Settings → Enable monitoring; confirm explanation
   dialog and Android permission prompt; deny once and verify graceful state;
   re-enable and grant.
3. Restart app; confirm monitoring state/permission restored and monitoring
   toggle reflects granted permission.
4. Send a controlled test SMS from an allowlisted provider sender (e.g. via
   adb/emulator console or a test device) with a valid credit format; confirm
   native queue drain, Payment Inbox entry, customer matching, and reward.
5. Test duplicate SMS (same reference) → duplicate row, no second ledger row.
6. Test unknown sender/format → not uploaded (unrecognized local event).
7. Test missing reference → pending/manual review, no auto-reward.
8. Test debit/OTP/password SMS → ignored, no entry.
9. Test permission revoke in system settings → app shows denied; toggling off
   clears pending queue.
10. Test process kill/restart and OEM battery saver behaviour; document any
    background limitations on the target device.
11. Verify tenant isolation with a second owner account.

## 8. Known limitations

- Real provider SMS formats have not been validated against live bank/wallet
  traffic in this environment; all fixtures are synthetic. Some providers are
  configured with the shared conservative bank grammar (see table) and should
  be verified with real samples before production enablement.
- Receipt-link verification is intentionally dormant by default: no host is
  enabled and no page parser is registered until each official `host:port` and
  an anonymized real receipt sample per provider are supplied and reviewed.
  `awashpay.awashbank.com:8225` and `receipt.zamzambank.com.et:443` are present
  only as disabled candidates.
- Newer verification rules also require registered receiving accounts/names per
  provider; a business without configured receivers stays in manual review.
- Android Gradle build was not available in this environment; Flutter
  analyze/test pass. Native Kotlin/Manifest changes need a real `flutter build`
  / device run.
- `RECEIVE_SMS` has Google Play restricted-permission implications (see §4).
- Background SMS delivery depends on Android/OEM restrictions; not guaranteed
  continuous.
- Local owner notifications are derived from local detection events + live
  pending payment fetch; there is no new backend owner-notifications endpoint.
- Payment reports performance card uses `/payments/summary`; backend reports do
  not yet have a dedicated payment-reward breakdown.
- CSV export copies CSV text to the clipboard (no file-share plugin added).
- Service image upload requires picking a file via `image_picker`; no camera
  capture added for services.
- Owner app cannot create/edit physical card batches or upload card designs
  (Super Admin endpoints only); owners can view/assign/update status/amount.
- Subscription management is read-only for owners (plans are assigned by Super
  Admin).
- Translations for owner keys in am/om/so are drafts pending native review.
- Existing backend test failures noted in §6 are pre-existing.
- The SMS ingest endpoint is legacy/hardened but still returns
  `PaymentsService.ingest` results (200) and remains optional; new integrations
  should call `/businesses/:businessId/payments`.

## 9. Files added / changed

### Backend — added
- `backend/src/payments/payment-providers.ts`
- `backend/src/payments/ebirr-sms-parser.ts`
- `backend/src/payments/payment-utils.ts`
- `backend/src/payments/dto/payment.dto.ts`
- `backend/src/payments/payments.service.ts`
- `backend/src/payments/payments.controller.ts`
- `backend/src/payments/payments.module.ts`
- `backend/src/payments/payment-utils.spec.ts`
- `backend/test/payments.e2e-spec.ts`
- `backend/prisma/migrations/20261228000000_add_payment_transactions/migration.sql`
- `backend/prisma/migrations/20261230180000_add_payment_sms_reviews/migration.sql`

### Backend — changed
- `backend/prisma/schema.prisma` — payment enums + `PaymentTransaction` model.
- `backend/src/app.module.ts` — registers `PaymentsModule`.
- `backend/src/sms/sms.ingest.controller.ts` — hardened, routes through
  `PaymentsService`, role + tenancy + provider checks, no direct ledger writes.
- `backend/src/sms/sms-payment-parser.ts` — ESM-safe crypto import, no random
  UUID reference invention, stricter phone/ref parsing.
- `backend/src/sms/sms.module.ts` — imports `PaymentsModule`.

### Mobile — added (under `mobile/lib/features/owner/`)
- `domain/owner_models.dart` — owner business, coin rule, service, campaign,
  staff, customer, analytics, transactions, report, card, subscription DTO
  models.
- `domain/payment_models.dart` — normalized immutable payment models and
  monitoring settings/status.
- `domain/ebirr_sms_parser.dart` - configurable EBirr template parser.
- `domain/payment_providers.dart` - provider registry + parsers.
- `data/owner_api.dart` — typed client for existing owner endpoints + new
  payment endpoints.
- `data/sms_monitoring_service.dart` — Dart bridge to native `wafa/sms`.
- `application/owner_business_controller.dart` — businesses from `/me`,
  persisted selection, active business provider.
- `application/owner_payment_controller.dart` — monitoring settings, permission
  flow, SMS drain/parse/upload, local event log.
- `application/owner_providers.dart` — dashboard/report/customers/transactions/
  cards/payments FutureProviders.
- `presentation/owner_login_screen.dart`
- `presentation/owner_shell.dart`
- `presentation/owner_dashboard_screen.dart`
- `presentation/owner_payment_inbox_screen.dart`
- `presentation/owner_payment_detail_screen.dart`
- `presentation/owner_payment_settings_screen.dart`
- `presentation/owner_customers_screen.dart`
- `presentation/owner_customer_detail_screen.dart`
- `presentation/owner_reports_screen.dart`
- `presentation/owner_more_screen.dart`
- `presentation/owner_staff_screen.dart`
- `presentation/owner_coin_rules_screen.dart`
- `presentation/owner_services_screen.dart`
- `presentation/owner_campaigns_screen.dart`
- `presentation/owner_cards_screen.dart`
- `presentation/owner_transactions_screen.dart`
- `presentation/owner_business_profile_screen.dart`
- `presentation/owner_subscription_screen.dart`
- `presentation/owner_notifications_screen.dart`
- `presentation/owner_settings_screen.dart`
- `presentation/widgets/owner_widgets.dart`

### Mobile — changed
- `lib/core/router/app_router.dart` — owner routes/shell + role redirects.
- `lib/core/storage/prefs.dart` — owner preference keys.
- `lib/features/auth/domain/app_user.dart` — `OwnedBusinessRef`,
  `ownedBusinesses`, `staffBusinessId`.
- `lib/features/auth/data/auth_api.dart` — email login + `_login` helper.
- `lib/features/auth/data/auth_repository.dart` — `loginWithEmail`.
- `lib/features/auth/application/auth_controller.dart` — `loginWithEmail` with
  OWNER-only enforcement.
- `lib/features/auth/presentation/login_screen.dart` — link to owner sign-in.
- `lib/l10n/app_{en,am,om,so}.arb` (+ generated l10n files) — owner strings.
- `android/app/src/main/kotlin/et/loyalty/loyalty/MainActivity.kt` — `wafa/sms`
  channel + SMS permission flow.
- `android/app/src/main/kotlin/et/loyalty/loyalty/SmsReceiver.kt` — added.
- `android/app/src/main/AndroidManifest.xml` — SMS permission/feature +
  receiver.

### Mobile tests — added
- `test/payment_parser_test.dart`
- `test/owner_models_test.dart`
- `test/app_owner_test.dart`

### Docs — added/changed
- `docs/owner-mobile-app.md` (this file).
- `docs/README.md` — link added.
- `PROJECT_DETAILS.md` — owner app + payments summary added.

---

## 10. Verify a payment from a photo / SMS receipt (owner & staff)

Flow: take a photo, pick a screenshot, scan a QR or share/paste SMS text →
backend extracts/validates fields and (for photos) runs server OCR → backend
opens the official receipt link itself → compares the official receipt with the
extracted data and the business's active registered receiving account → shows
one result: **Verified**, **Mismatch**, **Duplicate** or **Manual review**, with
a localized reason.

- Endpoints: `POST /api/v1/businesses/:businessId/payments/receipt-verify`
  (JSON fields + optional `receiptUrl`) and
  `POST /api/v1/businesses/:businessId/payments/receipt-verify/photo`
  (multipart `file` + fields). OWNER and STAFF; tenant-checked.
- A photo or OCR result alone **never** verifies or rewards a payment.
- Debit/outgoing messages are rejected (`PAYMENT_NOT_CREDIT` /
  `SMS_NOT_INCOMING_PAYMENT`) and never create a rewardable record.
- Missing receipt link, unreachable/disabled/unparsed receipt, missing date or
  unclear/low-confidence OCR ⇒ **Manual review**.
- Wrong receiver, amount, reference, date or payer ⇒ **Mismatch**; a reference
  already used in the business ⇒ **Duplicate**.
- Verified payments still require the owner's explicit existing **Process**
  action; verification never awards coins or writes the ledger.
- Receipt host allowlist (`DEFAULT_RECEIPT_SOURCES`) has candidate entries for
  Telebirr (`transactioninfo.ethiotelecom.et:443`), CBE
  (`mbreciept.cbe.com.et:443`), EBirr (`receipt.ebirr.com:443`), COOPay
  (`receipt.ebirr.com:443`, `/coopay`), Awash (`awashpay.awashbank.com:8225`)
  and ZamZam (`receipt.zamzambank.com.et:443`) — **all disabled by default**,
  with no production page parsers. A provider stays in Manual review until its
  exact host:port is confirmed and a parser built from an anonymized real
  receipt sample is reviewed and tested.
- SSRF protections remain: HTTPS only, exact host:port allowlist, no userinfo
  or IP literals, public-IP DNS pinning, no redirects, timeout, size,
  content-type and rate limits; raw receipt URLs are never logged or persisted.
