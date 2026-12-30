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
3. **Sign in / Sign up** — Phone number + 6-digit SMS OTP (`POST /auth/otp/request`
   + `POST /auth/otp/verify`). New users and unclaimed phone-earned accounts are
   created/claimed immediately with `fullName = null` and signed in straight to
   the client shell (no name or password step). Staff and password accounts can
   toggle **Sign in with password**.

Role decides the shell: CLIENT → client shell, STAFF → staff shell (same
binary; staff mode is described in [`guides/staff.md`](./guides/staff.md)).

## Client shell — 5 bottom tabs

`StatefulShellRoute.indexedStack` in `lib/core/router/app_router.dart`; a
client can never reach `/staff/*` (the router bounces them to `/home`).

**1. Home** (`/home`)
Greeting (`"Hi, {name}"` when set, otherwise a friendly greeting without a
name) with initials or profile picture, then **one wallet card per joined
business** with its coin balance (businesses never mix), a progress bar
(`"{balance} / {threshold} coins to unlock redeeming"`) while locked or an
**Active** badge once unlocked, a "Discover businesses" CTA when there are no
wallets yet, a QR hint, and an **offline banner** when the data came from cache.

**2. Discover** (`/discover`)
Search by name/city, category chips (All / Cafe / Hotel / Restaurant / Shop /
Other), business cards → **Business detail** (`/business/:businessId`):
business header (logo, name, category, city, address, description), **Join**
(once per business → creates the wallet), the wallet balance card, and the
**Services list** — each card shows name, description, coin pill, stock
("Unlimited" / "Out of stock") and a **Redeem** button pinned to a fixed
width so long names are never squeezed. Redeem is disabled until the customer
has joined and until the wallet reaches the business's activation threshold
(if configured).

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
Profile picture (gallery/camera via OS photo picker, resized ≤ 1024px) or
initials avatar, dismissible `"Add your name"` prompt when `fullName` is empty,
editable **Full name** (1–80 chars), **Email** (optional; blank removes it),
and **Bio** (up to 160 chars, **visible only to the user** — owners/staff only
see name or masked phone), **language switcher** (applies immediately),
**Sign out** (confirm dialog), and **Delete account** (password optional for
OTP-only accounts).

**7. QR screen** (`/qr`)
A **signed identity QR token valid 2 minutes** (`GET /client/qr`, throttled
30/min) that staff scan to identify the customer for earning. Refresh on
demand.

## Delete account (Profile → Delete account)

The app matches `guides/client.md` and the backend `POST /me/delete`:

- Red **Delete account** tile below Sign out opens a confirm dialog that
  explains the three effects: **personal data is erased** (phone tombstone, full
  name, email, bio, and avatar file on disk), **all sessions are revoked**, and
  the **pseudonymous ledger is retained** (the ledger is append-only and is
  never deleted).
- Password accounts must enter their password; OTP-only accounts (`passwordHash == null`)
  only need to confirm.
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
| `GET /client/wallets` | Balance and activation state (`activated`, `threshold`, `coinsToActivate`) per joined business |
| `GET /client/redemptions` | My redemption codes, newest first |
| `GET /client/transactions` | My coin history across businesses |
| `GET /client/notifications` | My notifications |
| `PATCH /client/profile` | Language / email |
| `GET /client/qr` | Signed 2-minute identity token (30/min) |
| `POST /client/redemptions` | Issue a redemption code (10/min; rejects with `422 REDEEM_WALLET_LOCKED` if locked) |
| `POST /me/delete` | Anonymize the account (see above) |

## Rules the client experience enforces

- **Coins are not cash** — no withdrawal and no cross-business movement;
  client-to-client transfers are allowed only inside one business for a 10%
  fee rounded up (sender pays amount + fee, recipient receives the amount).
  Balances are business-scoped and never move between businesses.
- **The ledger is append-only** — history can't be edited or deleted, even
  by account deletion (only the personal data attached to it is scrubbed).
- **Earning can be offline** (the staff EARN queue syncs later);
  **redemption requires internet**.
- QR tokens expire in **2 minutes**, redemption codes in **5 minutes**.
- Throttles: login 10/min, QR 30/min, redeem 10/min.
- The release build is HTTPS-only against
  `https://loyalty.oneco.solutions/api/v1` (no localhost defaults) and
  surfaces real network error causes (timeout / connection / certificate).
