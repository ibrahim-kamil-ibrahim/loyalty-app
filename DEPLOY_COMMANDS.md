# WAFA Platform — VPS Deployment Commands

> **SUPERSEDED / QUICK REFERENCE ONLY:** Use [`docs/deploy-runbook.md`](docs/deploy-runbook.md) and the repo script at **`/opt/loyalty/scripts/deploy-vps.sh`** as the operational source of truth. This file was updated to correct stale `/scripts/...` paths and misleading wallet/SMS notes.

Run these commands on your VPS server (via SSH), not from your local machine.

## Prerequisites
- SSH access to your VPS
- VPS has Docker + Docker Compose installed
- VPS repo is at `/opt/loyalty` with server-only `docker-compose.vps.yml` (never use `docker-compose.prod.yml` on the live server)
- Deploy only from a clean, reviewed commit; never from an uncommitted local working tree

## Step 1: Dry-run (recommended first)
```bash
cd /opt/loyalty
./scripts/deploy-vps.sh
```
This prints all commands without executing them. Review the output before proceeding.

## Step 2: Execute for real deployment
```bash
cd /opt/loyalty
./scripts/deploy-vps.sh --execute --commit <EXACT_COMMIT_HASH>
```

The script now:
- Creates a mode-`600` custom-format pre-deploy dump with `umask 077`, verifies it with `pg_restore --list`, and keeps the newest `KEEP_DEPLOY_DUMPS` (default `10`) `pre-deploy-*.dump` files.
- Checks `coin_wallets` activation invariants: **flags only** wallets where `activated_at IS NULL AND balance >= redeem_activation_coins` (must be `0`), and reports locked join-bonus wallets (`activated_at IS NULL` below threshold) as informational.
- Retries the health endpoint with backoff (`HEALTH_ATTEMPTS=12`, `HEALTH_DELAY_SECONDS=3` by default) and exits non-zero if unhealthy.

---

## Manual Deployment Steps (if not using the script)

### A. Pre-checks on VPS
```bash
cd /opt/loyalty

# Disk space
df -h

# Running containers
docker ps

# Current commit
git rev-parse HEAD
git log -1 --oneline

# Stack status (live VPS compose file only)
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod ps
```

### B. Backup database (MANDATORY before any migration)
```bash
cd /opt/loyalty
POSTGRES_USER="$(grep -E '^POSTGRES_USER=' .env.prod | cut -d= -f2- || echo loyalty)"
POSTGRES_DB="$(grep -E '^POSTGRES_DB=' .env.prod | cut -d= -f2- || echo loyalty)"
DUMP_FILE="/opt/loyalty/pre-deploy-$(date +%F-%H%M).dump"

(umask 077; docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod \
  exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > "$DUMP_FILE")
chmod 600 "$DUMP_FILE"
ls -lh "$DUMP_FILE"

docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod \
  exec -T postgres pg_restore --list < "$DUMP_FILE" >/dev/null

# Copy dump off VPS (on your local machine; backups/ is gitignored):
scp root@<VPS_HOST>:/opt/loyalty/pre-deploy-*.dump ./backups/
```

### C. Update code
```bash
cd /opt/loyalty
git fetch origin
git checkout <EXACT_COMMIT_HASH>
git log -1 --oneline
```

### D. Migrate database
```bash
cd /opt/loyalty
POSTGRES_USER="$(grep -E '^POSTGRES_USER=' .env.prod | cut -d= -f2- || echo loyalty)"
POSTGRES_DB="$(grep -E '^POSTGRES_DB=' .env.prod | cut -d= -f2- || echo loyalty)"

# Activation invariant: needs_attention MUST be 0; locked_join_bonus is informational.
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod \
  exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "
    SELECT
      count(*) FILTER (WHERE w.activated_at IS NULL AND w.balance >= r.redeem_activation_coins) AS needs_attention,
      count(*) FILTER (WHERE w.activated_at IS NULL AND (r.redeem_activation_coins IS NULL OR w.balance < r.redeem_activation_coins)) AS locked_join_bonus
    FROM coin_wallets w LEFT JOIN coin_rules r ON r.business_id = w.business_id;"

docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod \
  run --rm --entrypoint npx backend prisma migrate status

docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod \
  run --rm --entrypoint npx backend prisma migrate deploy
```

### E. Rebuild and recreate backend & web
```bash
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod \
  up -d --build backend web

docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod ps
```

### F. Verification
```bash
# Health endpoint (retry until the new containers are ready)
for i in $(seq 1 12); do
  if curl -fsS --max-time 10 https://loyalty.oneco.solutions/api/v1/health; then break; fi
  sleep 3
done

# Backend logs
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod logs --tail=100 backend
```

### G. Rollback (code/containers only)
```bash
cd /opt/loyalty
git checkout <PREVIOUS_COMMIT_HASH>
docker compose -p loyalty -f docker-compose.vps.yml --env-file .env.prod \
  up -d --build backend web
```

For database restore drills and backup/retention/offsite policy, see [`docs/backup-and-restore.md`](docs/backup-and-restore.md).
