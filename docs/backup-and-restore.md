# WAFA Platform — Backup, Retention, Offsite & Restore Drill

This document covers the `loyalty_postgres` backups for `/opt/loyalty` on the VPS. It does not modify or replace the other sites' backup scripts in `/root`.

## 1. Daily Local Backup

- Script in repo: `scripts/backup-vps-loyalty.sh`
- VPS install path: `/usr/local/sbin/backup-loyalty.sh` (root-owned, mode `750`)
- Destination: `/opt/loyalty/backups/loyalty-YYYYMMDD-HHMMSS.dump` (UTC timestamp, PostgreSQL custom format, mode `600`)
- Retention: `BACKUP_KEEP_DAYS` (default `14`), pruning only `loyalty-*.dump` files in the backup directory
- Log: `/var/log/loyalty-backup.log`
- Schedule: `/etc/cron.d/loyalty-backup`, daily at 02:45 server time (avoids other sites' 02:00/02:20/02:30/03:00 jobs)

Install/schedule exact commands:

```bash
install -o root -g root -m 750 scripts/backup-vps-loyalty.sh /usr/local/sbin/backup-loyalty.sh
cat >/etc/cron.d/loyalty-backup <<'EOF'
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
45 2 * * * root /usr/local/sbin/backup-loyalty.sh >> /var/log/loyalty-backup.log 2>&1
EOF
chmod 644 /etc/cron.d/loyalty-backup
```

Run manually once to verify:

```bash
/usr/local/sbin/backup-loyalty.sh
ls -lh /opt/loyalty/backups/loyalty-*.dump
```

The script uses `umask 077`, writes to a `.tmp` file, verifies with `pg_restore --list`, then atomically renames to `loyalty-*.dump` with mode `600`. Failed or empty dumps are removed and logged as errors.

## 2. Pre-deploy Dumps

`scripts/deploy-vps.sh` creates `/opt/loyalty/pre-deploy-YYYY-MM-DD-HHMM.dump` with `umask 077`/`chmod 600` and keeps the newest `KEEP_DEPLOY_DUMPS` (default `10`) matching `pre-deploy-*.dump` files. Existing pre-deploy dumps are also mode `600`.

## 3. Offsite Copy Plan

A backup on the same VPS disk is not sufficient. Existing crontab uses `rclone` with a `gdrive:` remote for `/root/backups/iqra` and `/root/backups/bilal` (see `/root/backup-sync-gdrive.sh`). Add a separate loyalty sync job after backup (do not mix with unrelated site scripts):

```bash
# Check remote exists (do not print credentials)
rclone listremotes
# Create a dedicated root-owned sync script
cat >/usr/local/sbin/loyalty-backup-offsite.sh <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
LOG=/var/log/loyalty-offsite.log
echo "=== $(date -Is) loyalty offsite sync ===" >> "$LOG"
rc=0
rclone copy /opt/loyalty/backups gdrive:skoolific-backups/loyalty \
  --include 'loyalty-*.dump' --log-file="$LOG" --log-level INFO --transfers 2 --checkers 4 || rc=$?
echo "exit: $rc" >> "$LOG"
exit "$rc"
EOF
chmod 750 /usr/local/sbin/loyalty-backup-offsite.sh
# Schedule after the daily backup (03:15 server time)
cat >/etc/cron.d/loyalty-backup-offsite <<'EOF'
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
15 3 * * * root /usr/local/sbin/loyalty-backup-offsite.sh >/dev/null 2>&1
EOF
chmod 644 /etc/cron.d/loyalty-backup-offsite
```

Notes:
- If Google Drive/offsite access is not desired or unavailable, replace the `rclone` line with an encrypted copy to your approved object storage / remote host. Never store `.env.prod` or database passwords inside the backup directory.
- `rclone copy` uploads new/changed `loyalty-*.dump` files without deleting anything on the remote. Apply a separate offsite retention policy (for example, prune remote files older than 30 days) so the remote copy does not grow without limit.
- Verify offsite copies by listing the remote directory periodically and confirming the newest `loyalty-*.dump` exists and is non-zero.
- Optional extra protection: `age` or `gpg` encrypt the dump before sync if the offsite target is not fully trusted.

## 4. Restore Drill to a Scratch Database

Run entirely inside the VPS Docker network, never restore over `loyalty`.

```bash
set -euo pipefail
cd /opt/loyalty
POSTGRES_USER="$(grep -E '^POSTGRES_USER=' .env.prod | cut -d= -f2- || echo loyalty)"
POSTGRES_DB="$(grep -E '^POSTGRES_DB=' .env.prod | cut -d= -f2- || echo loyalty)"
STAMP="$(date +%Y%m%d-%H%M%S)"
SCRATCH="loyalty_restore_drill_${STAMP}"
DUMP="$(ls -t backups/loyalty-*.dump | head -n 1)"

cleanup() {
  docker exec loyalty_postgres dropdb -U "$POSTGRES_USER" --if-exists "$SCRATCH" || true
}
trap cleanup EXIT

test -s "$DUMP"

# 1. Create scratch DB (no data in it)
docker exec loyalty_postgres createdb -U "$POSTGRES_USER" "$SCRATCH"

# 2. Restore newest verified backup into scratch DB
docker exec -i loyalty_postgres pg_restore -U "$POSTGRES_USER" -d "$SCRATCH" \
  --no-owner --no-privileges --exit-on-error < "$DUMP"

# 3. Sanity checks: migration count, key row counts, ledger invariant, language enum
docker exec loyalty_postgres psql -U "$POSTGRES_USER" -d "$SCRATCH" -v ON_ERROR_STOP=1 -c \
  "SELECT count(*) AS migrations FROM _prisma_migrations WHERE finished_at IS NOT NULL;"
docker exec loyalty_postgres psql -U "$POSTGRES_USER" -d "$SCRATCH" -v ON_ERROR_STOP=1 -c \
  "SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM businesses) AS businesses, (SELECT count(*) FROM coin_wallets) AS wallets, (SELECT count(*) FROM transactions) AS transactions;"
docker exec loyalty_postgres psql -U "$POSTGRES_USER" -d "$SCRATCH" -v ON_ERROR_STOP=1 -c \
  "SELECT w.business_id, w.customer_id, w.balance, COALESCE(SUM(t.coins),0) AS ledger
     FROM coin_wallets w
     LEFT JOIN transactions t ON t.customer_id=w.customer_id AND t.business_id=w.business_id
     GROUP BY 1,2,3 HAVING w.balance <> COALESCE(SUM(t.coins),0);"
docker exec loyalty_postgres psql -U "$POSTGRES_USER" -d "$SCRATCH" -v ON_ERROR_STOP=1 -c \
  "SELECT enumlabel FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid WHERE t.typname='Language' ORDER BY enumsortorder;"

# 4. Cleanup runs automatically via the EXIT trap (dropdb --if-exists).
```

Expected: restore command completes without errors, migration count matches `_prisma_migrations`, ledger mismatch query returns 0 rows, and `Language` labels include the expected values for that backup. Drop the scratch DB even on failure with `dropdb --if-exists`.

For a full drill, repeat monthly and record timestamp/dump filename/result in the backup log. Do not use the drill to alter production data.
