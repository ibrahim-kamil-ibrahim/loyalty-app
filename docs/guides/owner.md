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

6. **Redeem activation threshold (coins)** — optional minimum balance a
   customer must reach before they can redeem for the first time. Earning
   works normally while locked. Once reached (or manually activated by the
   owner), the wallet becomes **permanently active** even if the balance later
   drops to `0` or you raise the threshold.

### Worked example — Cafe X

- **ETB per coin**: `40` (`200 ETB = 5 coins`), **Bonus multiplier**: `1.0`
- **Minimum purchase**: `40 ETB`
- **Max coins per transaction**: `50`
- **Daily limit per customer**: `100`
- **Coin expiry**: `365` days
- **Max wallet balance**: `1,000`
- **Redeem activation threshold**: `200` coins (`= 8,000 ETB` of base purchases)

| Event | Balance before | What happens |
| --- | --- | --- |
| 30 ETB coffee | 0 | **Rejected** — below the `40 ETB` minimum purchase, 0 coins. |
| 200 ETB lunch | 0 | Earns **5 coins** (`200 ÷ 40`). Wallet stays **Locked** (`5 / 200`). |
| 4,000 ETB catering | 5 | Raw = 100 coins → **capped to 50** (`maxCoinsPerTransaction`). Balance `55` (50/100 daily limit used). |
| Second 4,000 ETB bill same day | 55 | Raw = 100 → capped to 50 (`100` daily limit reached). Balance `105`. |
| Third 4,000 ETB bill same day | 105 | **Rejected** — daily limit (`100`) already reached today. |
| Next day: 3,800 ETB bill | 105 | Raw = 95 → capped to 50. Balance `155`. |
| Next day: 2,000 ETB bill | 155 | Earns **50 coins**. Balance `205 ≥ 200` → wallet **unlocks permanently**! |
| Redeems 205 coins | 205 | Balance drops to `0`, wallet **stays Active** forever. |
| Balance near cap (980) + 2,000 ETB | 980 | Raw 50 → trimmed to **20 coins** (wallet room = `1,000 - 980`). |
| Coins unused for 365 days | — | Expired by the daily expiry job; never re-locks an active wallet. |

> **Threshold caution:** Setting a very high threshold (e.g. `1,000` coins =
> `40,000 ETB` at 40 ETB/coin) discourages casual customers from ever reaching
> their first reward. Start modest and **validate with 10–20 real customers
> first** before locking in a high threshold.

### VPS deployment order (backfill + enforcement)

Deploy the backend enforcement and the database migrations **together** (never
enforce before the backfill migration runs, because the backfill sets
`activated_at = now()` on all existing wallets so current customers stay active):

```bash
# 1. Backup PostgreSQL first
pg_dump "$DATABASE_URL" -Fc -f "backup-$(date +%F-%H%M).dump"

# 2. Apply migrations (includes activated_at backfill)
docker compose -f deploy/docker-compose.prod.yml exec backend npx prisma migrate deploy

# 3. Recreate backend with the new image/code
docker compose -f deploy/docker-compose.prod.yml up -d --build --force-recreate backend
```

## Things to remember

- **Coins are yours, not cash.** Customers cannot convert coins to money and
  cannot move coins to another business. Never promise cash for coins.
- **Phone number is the customer identifier.** Customers may have no name (only
  a phone number, shown masked as fallback), and customers without the app
  appear with an **"App not installed"** badge until they claim their account
  via OTP. You can opt a customer out of SMS alerts from the Customers drawer.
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
