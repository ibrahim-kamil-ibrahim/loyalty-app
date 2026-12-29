# WAFA SMS Templates

Complete inventory of every SMS message the WAFA backend can send.

- Templates are centralized in `backend/src/sms/sms-templates.ts`.
- Delivery goes through `SmsService` (`backend/src/sms/sms.service.ts`) → GeezSMS or the development console provider.
- Safeguards: SMS is a safe no-op when `SMS_ENABLED=false`, token/sender is missing, or under a test runner (`NODE_ENV=test` / `VITEST`). Failures are logged and never thrown into business flows.
- Product name is **WAFA**; the app is called the **WAFA app**. Business-scoped messages start with `{businessName}:`; messages without a business start with `WAFA`.
- Coin grammar always uses **`1 coin`** / **`{n} coins`**.
- **Segment limits:** Unicode-aware counting — GSM-7 messages up to **160 characters** (longer split at 153), Unicode text such as Amharic up to **70 characters** (longer split at 67 per part). See `splitMessage()`.
- Super Admin broadcast content (`title` + `body`) is sent as entered; it is not rewritten by the templates.

## Configurable optional variables

| Env variable | Template variable | Meaning | Default |
|---|---|---|---|
| `WAFA_APP_LINK` | `{appLink}` | WAFA app download / landing link | *(unset — phrase omitted)* |
| `WAFA_TERMS_LINK` | `{termsLink}` | Terms of use URL | *(unset — phrase omitted)* |
| `WAFA_SUPPORT_PHONE` | `{supportPhone}` | Support / SMS opt-out phone | *(unset — phrase omitted)* |

No values are invented: when a variable is blank/missing, its **whole phrase**
(`Get the WAFA app: …`, `Terms: …`, `Opt out: …`) is omitted from the SMS.
No legacy domain is hardcoded in SMS text.

---

## 1. Direct SMS templates

| # | Trigger | Recipient / condition | Exact template | Source |
|---|---|---|---|---|
| 1 | Login/signup OTP (`POST /auth/otp/request`) | Phone | `WAFA: Your verification code is {code}. Valid for {minutes} minutes. Do not share it.` | `auth/otp.service.ts` |
| 2 | Redeem-by-phone OTP (`POST /staff/redemptions/phone-request`) | Customer phone | `{businessName}: Code {code} redeems {priceCoins} coins for {serviceName}. Give it to staff only if you agree. Valid {minutes} min.` | `auth/otp.service.ts` |
| 3 | Earn coins for a **newly created unclaimed** customer | Customer phone, if not `smsOptOut` | `{businessName}: Welcome! You earned {coins} coins.` + optional ` Get the WAFA app: {appLink}` + optional ` Terms: {termsLink}` + optional ` Opt out: {supportPhone}` | `coin-engine/earn.service.ts` |
| 4 | Earn coins for an **existing** customer (unclaimed or claimed) | Customer phone, if not `smsOptOut` | `{businessName}: +{coins} coins. Balance: {balanceAfter}.` + optional ` Opt out: {supportPhone}` | `coin-engine/earn.service.ts` |
| 5 | Owner adds a customer **with starting coins > 0** | Customer phone, if not `smsOptOut` | `{businessName}: Welcome! Your Customer ID is {customerCode} with {coins} coins waiting.` + optional ` Get the WAFA app: {appLink}` + optional ` Opt out: {supportPhone}` | `customers/customers.service.ts` |
| 6 | Owner adds a customer **with zero starting coins** | Customer phone, if not `smsOptOut` | `{businessName}: Welcome! Your Customer ID is {customerCode}.` + optional ` Get the WAFA app: {appLink}` + optional ` Opt out: {supportPhone}` | `customers/customers.service.ts` |
| 7 | Phone-OTP redemption confirmed | Customer phone, if not `smsOptOut` | `{businessName}: {serviceName} redeemed for {priceCoins} coins. Balance: {balanceAfter} coins.` | `coin-engine/redemption.service.ts` |
| 8 | Client-to-client transfer: recipient (once after commit) | Recipient phone | `{businessName}: {sender} sent you {coins} coins. Balance: {balanceAfter}.` — see transfer sender rules below | `cards/cards.service.ts` |
| 9 | Physical card assigned **with coins loaded** | Customer phone | `{businessName}: Your card ({cardCode}) is active with +{coinsLoaded} coins. Balance: {walletBalance} coins.` | `cards/cards.service.ts` |
| 10 | Physical card assigned **with 0 coins loaded** | Customer phone | `{businessName}: Your loyalty card ({cardCode}) is now active.` | `cards/cards.service.ts` |

### Transfer sender rules (#8)

- `{sender}` = sender’s full name cleaned: line breaks and links (`http(s)://`, `www.`, `t.me/`) removed, whitespace collapsed, limited to **20 characters**. If the name is missing/blank after cleaning, `{sender}` = sender’s phone number.
- `{coins}` = `1 coin` when the amount is 1, otherwise `{n} coins`.
- `{balanceAfter}` = recipient wallet balance after the transfer.
- Sent only after the transfer commits, once per transfer. SMS failure never rolls back or fails the transfer.
- The recipient’s in-app notification uses the same sender name/phone:
  `{sender} sent you {coins} {coin/coins} at {businessName}. Balance: {balanceAfter}.`

Examples:
- `History Hotel: Selam Tesfaye sent you 10 coins. Balance: 15.`
- `History Hotel: Selam sent you 1 coin. Balance: 1.`
- `History Hotel: +251911000009 sent you 5 coins. Balance: 10.`

---

## 2. Notification-mirrored SMS templates

`PushService` (`backend/src/push/push.service.ts`) mirrors push events over SMS by
default using `"{title}: {body}"`. Events with a dedicated template pass an
explicit `sms` string to `PushService`; events that send their own direct SMS
pass `sms: false` to suppress the mirror (push and in-app notifications are
kept).

| # | Event | Title / Body (push + in-app) | SMS mirror | Recipient |
|---|---|---|---|---|
| 11 | Coins earned | title: `Coins earned` · body: `+{coins} coins` | **Suppressed** (`sms: false`); direct SMS #3/#4 is the only SMS | Customer (push only; SMS if not opted out via direct) |
| 12 | Redemption confirmed via code | title: `Redemption successful` · body: `{serviceName}: -{priceCoins} coins` | `{businessName}: {serviceName} redeemed for {priceCoins} coins. Balance: {balanceAfter} coins.` | Customer (active) |
| 13 | Service redeemed via phone OTP | title: `Service redeemed` · body: `{serviceName} (-{priceCoins} coins)` | **Suppressed** (`sms: false`); direct SMS #7 is the only SMS | Customer (push only; SMS if not opted out via direct) |
| 14 | Coins expiring soon | title: `Coins expiring soon` · body: `{expiringSoon} coins expire soon` | `{businessName}: {expiringSoon} coins expire on {expiryDate}. Visit us to use them.` (with singular `1 coin expires`) | Customer (active) |
| 15 | New active campaign | title: `New campaign` · body: `A new bonus campaign is live at {businessName}.` | `{businessName}: A new bonus campaign is live.` + optional ` Opt out: {supportPhone}` | All customers of the business (active) |
| 16 | Smart Payment Rewards reward | title: `Payment reward received` · body: `+{coinsAwarded} coins from {providerName}.` | `WAFA: +{coinsAwarded} coins from {providerName}. Balance: {balanceAfter}.` (singular `+1 coin`) | Customer (active) |
| 17 | Super Admin broadcast | title: `{input.title}` · body: `{input.body}` | `{input.title}: {input.body}` (content as entered) | Active users (all or selected role) |

`{expiryDate}` = earliest expiry date among the unspent lots expiring within the
7-day warning window, formatted as `YYYY-MM-DD` in `Africa/Addis_Ababa`.

### No-duplicate-SMS guarantee

- **Coins earned:** direct SMS #3/#4 is sent once per non-opted-out user; the
  push mirror is suppressed with `sms: false`. Push notification still fires.
- **Phone-OTP redemption:** direct SMS #7 is sent once per non-opted-out user;
  the push mirror is suppressed with `sms: false`. Push notification still fires.
- Every other event emits at most one SMS through its single path (direct or
  mirror). Broadcast recipients are de-duplicated before sending.

---

## 3. In-app-only notifications (NOT sent as SMS)

These create `notifications` rows but do not call `PushService`, so they produce no SMS:

| Event | Title | Body | Source |
|---|---|---|---|
| Card assigned | `{businessName} Card Activated` | `Card {cardCode} is active with {coinsLoaded} coins (balance: {walletBalance}).` or `Card {cardCode} is now linked to your account.` | `cards/cards.service.ts` |
| Transfer received | `{businessName}: Coins Received` | `{sender} sent you {coins} {coin/coins} at {businessName}. Balance: {balanceAfter}.` | `cards/cards.service.ts` |
| Owner adds customer | `Welcome to {businessName}` | `Your Customer ID is {customerCode} with {startingBalance} coins waiting in your wallet.` or `Your Customer ID at {businessName} is {customerCode}.` | `customers/customers.service.ts` |
| OTP account claimed with coins | `Welcome! You already have coins` | `Your account is now active with {claimedExistingCoins} coins waiting across {claimedBusinessesCount} business(es).` | `auth/auth.service.ts` |
| Expiry warning inbox row | `Coins expiring soon` | `{expiringSoon} coins expire within {expiryWarningDays} days.` | `coin-engine/expiry.service.ts` |

---

## 4. Placeholder reference

| Placeholder | Meaning |
|---|---|
| `{code}` | 6-digit OTP / redemption OTP |
| `{minutes}` | OTP TTL in minutes (default 5) |
| `{businessName}` | Business display name (falls back to `WAFA` if absent) |
| `{coins}`, `{coinsLoaded}`, `{coinsAwarded}`, `{expiringSoon}` | Integer coin amount, formatted as `1 coin` / `{n} coins` |
| `{balanceAfter}`, `{walletBalance}` | Wallet balance after action |
| `{customerCode}` | Business customer ID (e.g. `HH-AA001`) |
| `{cardCode}` | Physical card code (e.g. `LC-8F3A-9012`) |
| `{serviceName}` | Service name |
| `{priceCoins}` | Service price in coins |
| `{providerName}` | Payment provider name (e.g. Telebirr) |
| `{sender}` | Transfer sender cleaned name (≤20 chars) or phone |
| `{expiryDate}` | Expiry date `YYYY-MM-DD` (Addis Ababa) |
| `{appLink}`, `{termsLink}`, `{supportPhone}` | Configured optional variables (phrase omitted when unset) |
| `{input.title}` / `{input.body}` | Super Admin broadcast title/body (kept as entered) |
