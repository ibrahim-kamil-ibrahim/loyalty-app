# WAFA Platform — VPS Deployment Runbook

> [!IMPORTANT]
> **Before running this runbook:**
> - **Code readiness:** Ensure all intended changes are committed and pushed to `origin/main` first. Never deploy uncommitted local state.
> - **Do not touch other services:** Leave `/opt/bariisaa-tv` and `naik.bariisaatv.com` untouched.
> - **Secrets & SMS:** Never print, log, or commit `.env.prod`, passwords, or tokens. Production currently uses `SMS_ENABLED=true` with `SMS_PROVIDER=geezsms`; do not change without approval. Keep the GeezSMS IP allowlist unchanged.
> - **Append-only ledger:** Never `UPDATE` or `DELETE` rows in `transactions`.
> - **Compose file (critical):** The live VPS stack is defined by **`docker-compose.vps.yml`**, which exists **only on the server** at `/opt/loyalty` (untracked — not in git). It declares `name: loyalty`, pins container names (`loyalty_postgres`, `loyalty_backend`, `loyalty_web`), uses the **`loyalty_pgdata`** volume for the database and the **`loyalty_net`** network. **Pass `-f docker-compose.vps.yml -p loyalty --env-file .env.prod` for every compose command in this runbook.** Never substitute `docker-compose.prod.yml` on this server: compose sees a different config and will *replace* the live `postgres` container with one from the repo file — new container, **empty volume** (`loyalty_postgres-data`), different network. The real data stays safe in `loyalty_pgdata`, but the app's database goes offline until the original container is recreated from the vps file (`docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod up -d postgres`).

---

## Owner Notes (Important)

- **Enforced today:** `minPurchaseEtb` (min purchase), `maxCoinsPerTransaction` (max coins per transaction), `maxWalletBalance` (max wallet balance), and `dailyLimitPerCustomer` (daily limit) **ARE enforced** on earn.
- **Until Phase 2 is verified in production:** Leave **Redeem activation coins** (`redeemActivationCoins`) **EMPTY** on real businesses (such as History Hotel).

### Recommended First-Time Setup for a TEST Business (NOT History Hotel)

| Setting | Value |
| --- | --- |
| ETB per coin | `40` |
| Base multiplier | `1.0` |
| Min purchase (ETB) | `40` |
| Max coins per transaction | `50` |
| Daily limit per customer | `100` |
| Coin expiry (days) | `365` |
| Max wallet balance | `1000` |
| Redeem activation coins | *(leave empty for real businesses; optional on TEST business)* |

---

## A. Pre-checks on VPS

SSH into the VPS and inspect disk space, running containers, current commit, and compose status:

```bash
cd /opt/loyalty

# 1. Disk space (ensure enough free space for pg_dump and Docker image builds)
df -h

# 2. Running containers (confirm project name and that other sites are unaffected)
docker ps

# 3. Current git commit (save this hash for Rollback in Step G)
git rev-parse HEAD
git log -1 --oneline

# 4. Compose stack status (use -p loyalty if that is your active project; otherwise -p loyalty-prod)
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod ps
```

Also check which Prisma migrations are currently recorded on the VPS:

```bash
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod exec -T postgres \
  sh -c 'psql -U "${POSTGRES_USER:-loyalty}" -d "${POSTGRES_DB:-loyalty}" -c "SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY finished_at;"'
```

---

## B. Backup Database (Mandatory Before Any Migration)

Read `POSTGRES_USER` and `POSTGRES_DB` from `.env.prod` without printing `POSTGRES_PASSWORD`, dump to `/opt/loyalty/pre-deploy-YYYY-MM-DD-HHMM.dump` in custom format (`-Fc`), verify the file size, and verify readability with `pg_restore --list`:

```bash
cd /opt/loyalty

# Load only non-secret DB identifiers (never echo .env.prod or POSTGRES_PASSWORD)
POSTGRES_USER="$(grep -E '^POSTGRES_USER=' .env.prod | cut -d= -f2- || echo loyalty)"
POSTGRES_DB="$(grep -E '^POSTGRES_DB=' .env.prod | cut -d= -f2- || echo loyalty)"
DUMP_FILE="/opt/loyalty/pre-deploy-$(date +%F-%H%M).dump"

# 1. Create custom-format backup
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod exec -T postgres \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > "$DUMP_FILE"

# 2. Verify non-zero file size
ls -lh "$DUMP_FILE"

# 3. Prove the archive is readable
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod exec -T postgres \
  pg_restore --list < "$DUMP_FILE" | head -n 30
```

**Copy the dump off the VPS** (run on your local machine):

```bash
scp root@<VPS_HOST>:/opt/loyalty/pre-deploy-*.dump ./backups/
```

For the daily loyalty backup (retention, offsite copy, and restore drill), see [`docs/backup-and-restore.md`](backup-and-restore.md).

---

## C. Update Code

Fetch from origin and check out the **exact** commit hash you verified and pushed locally:

```bash
cd /opt/loyalty

git fetch origin
git checkout <EXACT_COMMIT_HASH>
git log -1 --oneline
```

---

## D. Migrate Database

Check migration status first, inspect the `coin_wallets` activation invariant before migrating, apply pending migrations inside a one-off `backend` container, and verify the invariant still reports `needs_attention = 0` (locked join-bonus wallets are informational only):

```bash
cd /opt/loyalty

POSTGRES_USER="$(grep -E '^POSTGRES_USER=' .env.prod | cut -d= -f2- || echo loyalty)"
POSTGRES_DB="$(grep -E '^POSTGRES_DB=' .env.prod | cut -d= -f2- || echo loyalty)"

# 1. Check pending migrations
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod \
  run --rm --entrypoint npx backend prisma migrate status

# 2. Before-migration wallet invariant: `needs_attention` MUST be 0; `locked_join_bonus` is informational
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod exec -T postgres \
  psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT count(*) FILTER (WHERE w.activated_at IS NULL AND w.balance >= r.redeem_activation_coins) AS needs_attention, count(*) FILTER (WHERE w.activated_at IS NULL AND (r.redeem_activation_coins IS NULL OR w.balance < r.redeem_activation_coins)) AS locked_join_bonus FROM coin_wallets w LEFT JOIN coin_rules r ON r.business_id = w.business_id;"

# 3. Apply migrations
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod \
  run --rm --entrypoint npx backend prisma migrate deploy

# 4. After-migration verification: `needs_attention` MUST be 0
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod exec -T postgres \
  psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT count(*) FILTER (WHERE w.activated_at IS NULL AND w.balance >= r.redeem_activation_coins) AS needs_attention, count(*) FILTER (WHERE w.activated_at IS NULL AND (r.redeem_activation_coins IS NULL OR w.balance < r.redeem_activation_coins)) AS locked_join_bonus FROM coin_wallets w LEFT JOIN coin_rules r ON r.business_id = w.business_id;"
```

> [!NOTE]
> Table and column names verified from [schema.prisma](../backend/prisma/schema.prisma): `CoinWallet` maps to `coin_wallets`, `activatedAt` maps to `activated_at`.

---

## E. Rebuild and Recreate `backend` and `web` Together

Rebuild and recreate **only** `backend` and `web` (never recreate or prune `postgres` or volumes). `docker-compose.vps.yml` automatically passes `NEXT_PUBLIC_API_URL=https://${DOMAIN}` as a build arg to `web`, and `backend`'s `docker-entrypoint.sh` runs `npx prisma migrate deploy` on boot:

```bash
cd /opt/loyalty

docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod \
  up -d --build backend web

docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod ps
```

---

## F. Verification

1. **Health endpoint:**
   ```bash
   curl -s https://loyalty.oneco.solutions/api/v1/health
   ```
   *(If your VPS also binds host-local ports via an override, you can additionally check `curl -s http://127.0.0.1:5000/api/v1/health` and `curl -sI http://127.0.0.1:5001/en/owner/login`.)*

2. **Backend logs (confirm clean startup, no errors, no SMS attempts):**
   ```bash
   docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod logs --tail=100 backend
   ```

3. **Web UI checks (in browser):**
   - `https://loyalty.oneco.solutions/en/owner/login` loads cleanly.
   - `https://loyalty.oneco.solutions/en/owner/coin-rules` displays the new fields: **Min purchase**, **Max coins per transaction**, **Max wallet balance**, and **Redeem activation coins**.
   - `https://loyalty.oneco.solutions/en/owner/customers` displays customer **wallet state**.

4. **Quick smoke test on a TEST business only (NOT History Hotel):**
   - Configure the TEST business coin rule using the recommended values at the top of this runbook.
   - Verify the example calculator and save the rule.
   - Perform one test earn below `minPurchaseEtb` (rejected) and one at/above `minPurchaseEtb` (succeeds, capped by `maxCoinsPerTransaction`).

---

## G. Rollback

### Code / Container Rollback (Preferred)
If the new `backend` or `web` build misbehaves, revert to the previous commit recorded in Step A and rebuild `backend` and `web`:

```bash
cd /opt/loyalty
git checkout <PREVIOUS_COMMIT_HASH>
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod \
  up -d --build backend web
```

### Database Restore (`pg_restore`) — Use With Extreme Caution
- **When to use:** Only if a migration corrupted data or broke compatibility with the previous release and a code-only rollback cannot run.
- **When NOT to use:** Do **NOT** run `pg_restore` for routine UI/API bugs or after real customer/staff transactions have been written since the backup — **restoring overwrites and loses all data written after the backup timestamp**. Ask the project owner before running `pg_restore`.

If approved:

```bash
cd /opt/loyalty
POSTGRES_USER="$(grep -E '^POSTGRES_USER=' .env.prod | cut -d= -f2- || echo loyalty)"
POSTGRES_DB="$(grep -E '^POSTGRES_DB=' .env.prod | cut -d= -f2- || echo loyalty)"

docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod stop backend web
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod exec -T postgres \
  pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists < /opt/loyalty/pre-deploy-YYYY-MM-DD-HHMM.dump
```

---

## H. Post-Deploy Security Hardening (Do Not Skip)

1. **Change the weak seeded admin password** (`admin@loyalty.et` / `admin123`) immediately via the admin portal or API.
2. **Rotate the VPS `root` password** (`passwd`).
3. **Switch SSH to key-based authentication** (`~/.ssh/authorized_keys`, then set `PasswordAuthentication no` in `/etc/ssh/sshd_config` and reload `sshd`).
