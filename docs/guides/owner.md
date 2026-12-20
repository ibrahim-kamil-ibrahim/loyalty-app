# Business Owner — quick guide

Who this is for: the person who runs one business (for the pilot, History
Hotel). You only ever see your own business. Other businesses are invisible to
you, in the UI and in the API.

Sign in at `https://<your-domain>/en/owner/login` with your email and password.
The pilot seed account is `owner@historyhotel.et`.

## Set up once (before the pilot)

1. **Business Profile** — name, category, city, address, short description, logo.
2. **Coin Rules** — decide how many ETB make 1 coin (the seed is 100 ETB = 1
   coin), the base multiplier, how many days coins last, a daily limit per
   customer, and (optionally) a minimum purchase, a max-coins-per-sale cap, and
   a max wallet balance. Leave any of the three optional limits empty for no
   limit. The page shows a live example so you can check the maths — see "How to
   choose your coin settings" below.
3. **Services** — add what customers can redeem (room nights, breakfast, airport
   pickup…). Each service has a coin price and an optional stock count. You can
   upload a photo for each service.
4. **Staff** — create a staff login for each cashier/receptionist, and reset the
   password if someone forgets it. Deactivate staff who leave.
5. **Campaigns** — optional double-coin periods or birthday bonuses. Give each
   campaign a start and end date.

## Everyday pages

| Page | What you use it for |
| --- | --- |
| **Dashboard** | Customers, coins issued and redeemed, revenue influenced, top services, recent activity. |
| **Customers** | Each customer's balance and full transaction history for your business. |
| **Transactions** | Filter by type and date, export CSV. |
| **Reports** | Daily / weekly / monthly totals, export CSV. |
| **Subscription** | Your current plan and plan history. |

## How to choose your coin settings

Think of the limits as guardrails, not penalties. Coins are computed
server-side in a fixed order — the **minimum purchase** is checked first, then
the rate × multiplier, then the **per-sale cap**, then the **wallet room**, then
the **daily limit** — so each setting does one clear job:

1. **ETB per coin** sets the base rate. `10 ETB = 1 coin` means a 250 ETB sale
   earns 25 coins (before any campaign multiplier).
2. **Minimum purchase (ETB)** — the smallest sale that earns anything. With a
   50 ETB minimum, a 30 ETB sale earns **no coins** (the staff app says so and
   does not award); a 50 ETB sale earns normally. Use it to stop tiny change
   sales flooding the ledger.
3. **Max coins per transaction** — the ceiling for one sale. With a 100-coin
   cap, a sale that would earn 140 coins is awarded **100** and the success
   screen says *"(limit reached)"*. Use it to bound one outsized bill.
4. **Max wallet balance (coins)** — the ceiling on a customer's balance at your
   business. With a 500-coin cap, a customer near 500 can only earn the few
   coins of room they have left; once they reach 500, further earns are
   **rejected** ("wallet is full") until they redeem. Use it to cap your total
   liability per customer.
5. **Daily limit per customer** (existing) — caps coins earned per customer per
   Addis-Ababa day; 0 = no limit.

Worked example — `10 ETB = 1 coin`, minimum `50 ETB`, max `100` coins per sale,
wallet max `500`:

| Sale | Balance before | Result |
| --- | --- | --- |
| 30 ETB | 0 | **Rejected** — below the 50 ETB minimum, no coins. |
| 250 ETB | 0 | 25 coins (250 ÷ 10). Under every cap. |
| 1,200 ETB | 0 | 120 → **capped to 100** ("limit reached"). |
| 100 ETB | 495 | 10 coins, but only 5 wallet room left → awarded 5, balance 500. |
| 100 ETB | 500 | **Rejected** — wallet is full. |

The Example calculator on the Coin Rules page previews the minimum and the
per-sale cap for a test amount. Campaign multipliers and the wallet/daily
limits are applied by the server at earn time.

## Things to remember

- **Coins are yours, not cash.** Customers cannot convert coins to money and
  cannot move coins to another business. Never promise cash for coins.
- **Every change is audited.** Changing a coin rule or deactivating staff is
  recorded with your account and the time.
- **Redeem only when the customer is present.** Staff scan or type the customer's
  short code, then confirm. The coins leave the balance only at confirm time.
- **A pending redemption expires after 5 minutes.** If it expires, ask the
  customer to request a new code.
- **Staff need internet to redeem** (and to earn, unless the phone queued the
  earn while offline — see the Staff guide).
- **Check reports weekly.** Compare coins issued with coins redeemed; a large
  gap is normal early on, but a sudden jump is worth a look.

## Afaan Oromoo gabaabaa

Abbootiin daldalaa qofti daldala isaanii ni argatu; daldala biraa hin
argatan. Duraan dura qabeenya daldalaa, seera kooyinii (ETB meeqatu kooyinii
tokko ta'a), tajaajila, hojjettoota fi kampaaniilee qopheessi. Guyyaa guyyaan
maamila, herrega kooyinii, gabaasa fi CSV ilaali. Kooyiniin maallaqa hin ta'u;
daldala tokkoo irraa gara biraatti hin ce'u. Yeroo maamilli jiru qofa
redemption mirkaneessi. Torban torbaniin gabaasa ilaali.
