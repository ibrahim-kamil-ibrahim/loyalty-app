# Owner portal — every page, one by one

Audience: the Business Owner (pilot: History Hotel). All pages live under
`/en/owner` (also `/am`, `/om`). The shell is protected: sign in at
`/en/owner/login` with the owner **email + password**; the sidebar + topbar
render only for authenticated OWNER accounts linked to a business. An owner
with no business sees "No business yet — your account is not linked to a
business. Contact the platform administrator."

## Pages

1. **Dashboard** — `/en/owner`
   "{business} at a glance." Four stat cards: Customers (joined your
   business), Coins issued, Coins redeemed, Revenue influenced (ETB spent by
   customers earning coins). Below: a bar chart of coins issued vs redeemed
   (last 14 buckets), a ranked **Top services** list, and the last 5
   transactions (status, phone, signed coins, date) with a **View all** link
   to Transactions.
   Endpoints: `GET /businesses/{id}/reports?period=daily`,
   `GET /businesses/{id}/transactions?limit=5`.

2. **Business Profile** — `/en/owner/profile`
   "How your business appears to customers." Form: Name, Category, City,
   Address, Description, Logo URL (a hosted image URL; service images are
   uploaded on the Services page). Side card: status badge, owner account id,
   created date. **Save changes** → "Profile saved."
   Endpoints: `GET|PATCH /businesses/{businessId}`.

3. **Coin Rules** — `/en/owner/coin-rules`
   "How customers earn coins at your business." Single-rule editor (only the
   first rule applies): ETB per coin (100 = 100 ETB → 1 coin), base
   multiplier (1.00 = no bonus; campaigns can raise it), coin expiry days
   (0 = never expire), daily limit per customer (0 = none), Active checkbox
   ("Inactive rules stop all earning."). Optional limits (leave empty for no
   limit): **Minimum purchase (ETB)** — a sale below this earns no coins;
   **Max coins per transaction** — caps the coins from a single earn;
   **Max wallet balance (coins)** — caps a customer's balance at your business
   (earns are trimmed, and rejected once the wallet is full); and **Coins
   needed before redeeming (activation threshold)** (`redeemActivationCoins`) —
   locks redeeming until the balance reaches the threshold, then activates
   permanently (sticky). A live helper estimates the ETB spend needed
   (`threshold × etbPerCoin`, ignoring campaigns/multipliers), warns if
   `coinExpiryDays` is short relative to the threshold, and blocks saving if
   `maxWalletBalance < threshold`. A live **Example calculator** mirrors
   `evaluateEarn()` (minimum purchase, per-transaction cap, wallet room, and
   daily limit).
   Actions: **Save rule**; **Delete rule** (confirm: "Earning will stop until
   you create a new rule.").
   Endpoints: `GET|POST /businesses/{id}/coin-rules`,
   `PATCH|DELETE /businesses/{id}/coin-rules/{ruleId}`.

4. **Services** — `/en/owner/services`
   "What customers can redeem with your coins." Search + table
   (service with thumbnail/initial and description, price in coins, stock
   "Unlimited"/"No stock left", status) with cursor pagination.
   Actions: **New service**; row/click opens a drawer with Name,
   Description, Price (integer ≥ 1), Stock (empty = unlimited), Status, a
   display-only **Price helper** (`ceil(serviceEtb ÷ (returnRate × etbPerCoin))`
   and reference return %), and — for existing services — **Image upload**
   (PNG/JPEG/WebP up to 5 MB) with preview. **Delete** is blocked for services with redemptions (deactivate
   instead: "Customers will no longer see it.").
   Endpoints: `GET|POST /businesses/{id}/services`,
   `PATCH|DELETE /businesses/{id}/services/{serviceId}`,
   `POST /businesses/{id}/services/{serviceId}/image`.

5. **Staff** — `/en/owner/staff`
   "People who award and redeem coins for your business." Table: phone (+email
   or "No email"), language (EN/AM/OM), status, created. A freshly created or
   reset temporary password is shown once in a banner with copy.
   Actions: **Add staff** (inline form: phone, optional email, language →
   "Create account", temporary password revealed once); **Reset password**
   (new temporary password; the old one stops working); **Deactivate /
   Reactivate** ("They can no longer award or redeem coins."); row click →
   detail drawer (ids, phone, email, language, status, created; passwords are
   stored hashed and can never be shown — use Reset password).
   Endpoints: `GET|POST /businesses/{id}/staff`,
   `PATCH /businesses/{id}/staff/{staffId}`,
   `POST /businesses/{id}/staff/{staffId}/reset-password`.

6. **Customers** — `/en/owner/customers`
   "Everyone who joined your business." Search by phone + table (name or
   masked phone fallback, **"App not installed"** badge when unclaimed, phone,
   language, balance in coins, Locked/Active status badge and `balance / threshold`
   activation progress, joined) with cursor pagination. Row click → detail
   drawer (id, phone, email, app status, SMS alerts status, language, balance,
   activation state, joined) plus the customer's last 10 transactions, an
   **Activate wallet** action (`ConfirmDialog` with required reason, audit-logged,
   no ledger row), and an **Opt out of SMS / Re-enable SMS** toggle.
   Endpoints: `GET /businesses/{id}/customers`,
   `POST /businesses/{id}/customers/{customerId}/activate-wallet`,
   `POST /businesses/{id}/customers/{customerId}/sms-opt-out`,
   `GET /businesses/{id}/transactions?customerId=`.

7. **Transactions** — `/en/owner/transactions`
   "Every coin movement at your business." Filters: type (All / EARN /
   REDEEM / ADJUST / EXPIRE), from/to dates, Apply/Clear. Table: date, type
   badge, customer phone, staff, signed coins (green/red), amount in ETB,
   with cursor pagination. **Export CSV** downloads `transactions.csv`.
   Read-only — the ledger is append-only; nothing here can be edited.
   Endpoints: `GET /businesses/{id}/transactions` (+`format=csv`).

8. **Campaigns** — `/en/owner/campaigns`
   "Temporary multipliers that boost earning." Status filter (All / Draft /
   Active / Ended); table: type (label + ×multiplier), status, starts →
   ends. **New campaign** (or row click) opens a drawer: quick presets
   "×2 Double coins" and "Birthday bonus", type (Multiplier / Bonus coins —
   bonus coins are recorded as a BONUS_COINS campaign; birthday targeting
   needs a customer birthdate the platform does not have yet), multiplier
   (1.50 = +50%; the highest active MULTIPLIER applies to earns),
   starts/ends, status. **Delete** stops the multiplier immediately.
   Endpoints: `GET|POST /businesses/{id}/campaigns`,
   `PATCH|DELETE /businesses/{id}/campaigns/{campaignId}`.

9. **Reports** — `/en/owner/reports`
   "Your coin activity over time." Period (daily/weekly/monthly) + from/to
   dates. Issued vs Redeemed bar chart, bucket table (period, issued,
   redeemed, active customers) with totals and a **Revenue influenced (ETB)**
   footer, and a ranked **Top services** list. **Export CSV** downloads
   `report-{period}.csv`.
   Endpoints: `GET /businesses/{id}/reports` (+`format=csv`).

10. **Subscription** — `/en/owner/subscription`
    "Your plan on the platform." Current plan card (plan, status,
    starts → ends) and a history table. No plan yet → "Contact the platform
    administrator to get one." Read-only; the plan is assigned by the Super
    Admin.
    Endpoint: `GET /businesses/{id}/subscriptions`.

11. **Sign in** — `/en/owner/login`
    "Business Owner sign in" — **email + password** (not phone). Rejects
    non-OWNER accounts ("This account is a Business Owner."). On success the
    refresh-token session cookie is set and the portal opens at `/owner`.
    A "Back to the public site" link returns to the landing page.

## Sidebar order

Dashboard, Business Profile, Coin Rules, Services, Staff, Customers,
Transactions, Campaigns, Reports, Subscription. The topbar shows the business
switcher (when the owner has more than one business), the locale switcher and
Sign out (with confirm).
