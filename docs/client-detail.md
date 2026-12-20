# The client (customer) experience in detail

"Client" = the customer using the **Flutter mobile app** (`mobile/`). There is
no web client portal — the web side is only the public landing page, legal
pages, and the two consoles (admin/owner). Clients earn and spend coins
entirely in the app. The short customer-facing guide is
[`guides/client.md`](./guides/client.md); this document describes what the
app actually does, screen by screen.

## Onboarding (first launch)

1. **Language picker** — English, አማርኛ, Afaan Oromoo (saved as `app.locale`).
2. **Consent screen** — checkboxes for Terms of Use, Privacy Policy and Coin
   Policy; "Agree and continue" stays disabled until both are ticked. The
   policy texts open under `/policy/:doc` (the same texts as the web
   `/legal/*` pages).
3. **Sign in / Create account** — phone + 6-digit password. Create account:
   full name, phone, an optional **Email** (validated only when filled, sent
   only when provided), password + confirm, terms checkbox. On success the
   account is created **and signed in immediately**.

Role decides the shell: CLIENT → client shell, STAFF → staff shell (same
binary; staff mode is described in [`guides/staff.md`](./guides/staff.md)).

## Client shell — 5 bottom tabs

`StatefulShellRoute.indexedStack` in `lib/core/router/app_router.dart`; a
client can never reach `/staff/*` (the router bounces them to `/home`).

**1. Home** (`/home`)
Greeting with the customer's name, then **one wallet card per joined
business** with its coin balance (businesses never mix), a "Discover
businesses" CTA when there are no wallets yet, a QR hint, and an **offline
banner** when the data came from cache.

**2. Discover** (`/discover`)
Search by name/city, category chips (All / Cafe / Hotel / Restaurant / Shop /
Other), business cards → **Business detail** (`/business/:businessId`):
business header (logo, name, category, city, address, description), **Join**
(once per business → creates the wallet), the wallet balance card, and the
**Services list** — each card shows name, description, coin pill, stock
("Unlimited" / "Out of stock") and a **Redeem** button pinned to a fixed
width so long names are never squeezed. Redeem is disabled until the customer
has joined.

**3. Redeem flow** (`/redeem`)
Confirm dialog ("Redeem {service} for {n} coins?") → a **short code screen
valid 5 minutes** with countdown, a "waiting for staff" state, success (with
the balance after), and an **expired** state with "Get a new code". Coins are
deducted **only after staff confirm** on their phone.

**4. History** (`/history`)
The append-only ledger for the client: **Earned / Spent / Expired /
Adjusted** entries across businesses, newest first, with an empty state.

**5. Notifications** (`/notifications`)
Push + in-app notifications (the backend mirrors them over SMS when push is
not configured).

**6. Profile** (`/profile`)
Avatar initial, full name, phone, role badge (Client/Staff), **language
switcher** (applies immediately), **Sign out** (confirm dialog), and — since
the delete-account fix — a red **Delete account** action (see below).

**7. QR screen** (`/qr`)
A **signed identity QR token valid 2 minutes** (`GET /client/qr`, throttled
30/min) that staff scan to identify the customer for earning. Refresh on
demand.

## Delete account (Profile → Delete account)

The app matches `guides/client.md` and the backend `POST /me/delete`:

- Red **Delete account** tile below Sign out opens a confirm dialog that
  explains the three effects: **personal data is erased**, **all sessions are
  revoked**, and the **pseudonymous ledger is retained** (the ledger is
  append-only and is never deleted).
- The dialog requires the account **password** — the API demands it to
  re-prove ownership before anything is erased (`confirmation: 'DELETE'`).
- On success the app clears the local session, cached profile and tokens;
  the router returns to sign-in. Server errors (wrong password, business
  ownership) keep the dialog open and show the real reason.

## Client API surface (`/api/v1`, all `@Roles(CLIENT)`, scoped to the token's user)

| Endpoint | Purpose |
| --- | --- |
| `GET /client/businesses` | Cursor-paginated ACTIVE businesses (search/city filters) |
| `POST /client/businesses/:id/join` | Creates the wallet |
| `GET /client/businesses/:id/services` | Active services of an active business |
| `GET /client/wallets` | Balance per joined business |
| `GET /client/redemptions` | My redemption codes, newest first |
| `GET /client/transactions` | My coin history across businesses |
| `GET /client/notifications` | My notifications |
| `PATCH /client/profile` | Language / email |
| `GET /client/qr` | Signed 2-minute identity token (30/min) |
| `POST /client/redemptions` | Issue a redemption code (10/min) |
| `POST /me/delete` | Anonymize the account (see above) |

## Rules the client experience enforces

- **Coins are not cash** — no withdrawal, no transfers; balances are
  business-scoped and never move between businesses.
- **The ledger is append-only** — history can't be edited or deleted, even
  by account deletion (only the personal data attached to it is scrubbed).
- **Earning can be offline** (the staff EARN queue syncs later);
  **redemption requires internet**.
- QR tokens expire in **2 minutes**, redemption codes in **5 minutes**.
- Throttles: login 10/min, QR 30/min, redeem 10/min.
- The release build is HTTPS-only against
  `https://loyalty.oneco.solutions/api/v1` (no localhost defaults) and
  surfaces real network error causes (timeout / connection / certificate).
