# Admin portal — every page, one by one

Audience: the platform operator (Super Admin). All pages live under
`/en/admin` (also `/am`, `/om`). The shell is protected: sign in at
`/en/admin/login` with a Super Admin email + password; the sidebar + topbar
render only for authenticated Super Admins.

## Pages

1. **Dashboard** — `/en/admin`
   Platform totals as stat cards: Businesses (total / active / pending),
   Customers (total accounts), Transactions (redemptions used), Coins
   outstanding. Below: a bar chart of coins issued vs redeemed for the
   last 14 days, a breakdown of businesses by status (active / pending /
   suspended), and a breakdown of redemptions by status
   (used / pending / expired / cancelled).

2. **Businesses** — `/en/admin/businesses`
   Table of businesses (name, owner, city, category, created) with search
   and a status filter. Actions:
   - **Register** — name, owner (pick an existing owner or register a new
     owner inline), city, category, description, address, logo.
   - **Edit** — change the editable fields.
   - **Approve** (pending → active) and **Suspend** —
     suspend stops new earns/redemptions but keeps the ledger.
   - **Delete** — blocked (409) if the business has ledger history.
   - **Detail** — drawer with the business details.

3. **Owners** — `/en/admin/owners`
   Table of owner accounts (full name, phone, email). Actions:
   - **Register** — full name, phone, email, password; a temporary
     password is generated and shown once.
   - **Edit** — name, email, optional new password.
   - **Reset password** — generates a new temporary password (shown once).
   - **Delete** — blocked if the owner still has a business.
   - **Detail** — drawer with id, user id, phone, email, status, created
     date, password reveal/copy.

4. **Customers** — `/en/admin/customers`
   Table of client accounts (phone, email, language, businesses joined,
   total coins, joined) with search by phone/email. Actions:
   - **Register** — full name, phone, optional email; a password is
     generated automatically and shown once.
   - **Edit** — name, email, language, optional new password.
   - **Reset password** — new temporary password (shown once).
   - **Suspend / Activate** — suspend blocks sign-in; the ledger is kept.
   - **Delete** — blocked if the customer has ledger history.

5. **Subscriptions** — `/en/admin/subscriptions`
   Pick a business, then **Assign plan** (plan, starts, ends) or
   **Cancel** the current subscription. Shows the current plan history.
   (The plan is informational for now.)

6. **Fraud Monitor** — `/en/admin/fraud`
   List of advisory flags (type, customer/staff, status open/resolve,
   metadata). Filters: open only, resolved only, all; filter by type.
   **Resolve** a flag with a resolution note.

7. **Broadcast** — `/en/admin/broadcast`
   Form: title, message, audience (everyone or one role). **Send**
   delivers to active users; shows how many were sent.

8. **Reports** — `/en/admin/reports`
   Period (daily / weekly / monthly), from/to dates. Table of buckets
   (issued, redeemed), active customers, top services. **Export CSV**.

9. **Audit Log** — `/en/admin/audit-logs`
   Filter by action and entity. List of entries (action, entity, actor,
   metadata, when) with a detail view. Read-only.

10. **Settings** — `/en/admin/settings`
    Account info (email, phone, user ID, role), language (applies to the
    whole portal immediately), sign out (with confirm), about
    (API endpoint, portal version, runtime).

11. **Sign in** — `/en/admin/login`
    Email + password. Only Super Admin accounts can sign in; other
    accounts are rejected.

## Sidebar order

Dashboard, Businesses, Owners, Customers, Subscriptions, Fraud Monitor,
Broadcast, Reports, Audit Log, Settings.
