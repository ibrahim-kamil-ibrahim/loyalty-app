# Super Admin — quick guide

Who this is for: the platform operator. The Super Admin sees **every** business,
but changes only platform-level settings. Coins still belong to each business.

Sign in at `https://<your-domain>/en/admin/login` (also `/am` or `/om`) with the
Super Admin email and password. The pilot seed account is `admin@loyalty.et`.

For the page-by-page walkthrough of the whole portal (every page, its actions
and endpoints), see [`../admin-pages.md`](../admin-pages.md).

## Your daily pages

| Page | What you do there |
| --- | --- |
| **Dashboard** | Platform totals: businesses, customers, coins issued vs redeemed (last 14 days). |
| **Businesses** | Register a new business (assign an owner), approve or suspend it, open its details. |
| **Customers** | Search clients, open a client's balances and history. |
| **Subscriptions** | Assign or cancel a plan (Free / Standard / Premium) for one business. |
| **Fraud Monitor** | Review advisory fraud flags and mark them resolved with a note. Flags never block a sale. |
| **Broadcast** | Send an in-app + push message to all users or to one role. |
| **Reports** | Daily / weekly / monthly totals and CSV export. |
| **Audit Log** | Every important action, who did it and when. Read-only. |
| **Settings** | Your account, language, sign out, runtime information. |

## Things to remember

- **Approve before use.** A business must be `ACTIVE` before its owner, staff, or
  customers can earn coins.
- **Owners are people first.** Register the owner account, then register the
  business and pick that owner.
- **You cannot edit a business's coins.** Coin rules, services, campaigns and
  staff belong to the owner. Your job is oversight, not daily operation.
- **Suspending a business** stops new earns and redemptions but keeps the ledger.
  Existing balances are not deleted.
- **Fraud flags are signals, not verdicts.** Read the metadata, talk to the owner
  if needed, then resolve with a short note.
- **Broadcast carefully.** It reaches real phones. Test the text with one role
  first, then send to everyone.
- **Export reports on a schedule.** CSV exports are the source for the weekly
  pilot metrics (see `docs/pilot-checklist.md`).

## Afaan Oromoo gabaabaa

Super Admin qofti daldaltoota hunda ni argata, garuu qabeenya daldalaa tokkoo
tokkoon hin jijjiiru. Daldala haaraa galmeessuu, mirkaneessuu yookaan
dhaabuuf, koodii waliigaltee (subscription) ramaduu, akkasumas mala of
eeggannoo (fraud) ilaaluuf fayyadama. Gabaasa guyyaa, torbanii fi ji'aa CSV
keessatti baasuu ni danda'ama. Wanti tokkoon tokkoon isaa `Audit Log`
keessatti galmaa'a. Broadcast ergaa duraa nama tokkoon qorrachisii booda
hundaaf ergi.
