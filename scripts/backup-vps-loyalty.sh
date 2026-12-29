# WAFA Platform — VPS Backup Script (loyalty_postgres)
#
# Install on VPS as /usr/local/sbin/backup-loyalty.sh (root-owned, mode 750)
# Schedule daily via /etc/cron.d/loyalty-backup (see docs/backup-and-restore.md).
#
# - Creates a custom-format dump from the live loyalty_postgres container.
# - Uses umask 077 and chmod 600 so only root can read dumps.
# - Writes to a temp filename first, verifies with pg_restore --list, then
#   atomically renames into place. Failed dumps are removed.
# - Keeps BACKUP_KEEP_DAYS days (default 14) and never touches non-matching files.

set -euo pipefail
umask 077

DEPLOY_DIR="${DEPLOY_DIR:-/opt/loyalty}"
ENV_FILE="${ENV_FILE:-$DEPLOY_DIR/.env.prod}"
BACKUP_DIR="${BACKUP_DIR:-$DEPLOY_DIR/backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
COMPOSE_PROJECT="${COMPOSE_PROJECT:-loyalty}"
COMPOSE_FILE="${COMPOSE_FILE:-$DEPLOY_DIR/docker-compose.vps.yml}"
LOG_FILE="${LOG_FILE:-/var/log/loyalty-backup.log}"

log() {
  local line
  line="$(date -Is) $*"
  echo "$line"
  echo "$line" >> "$LOG_FILE" 2>/dev/null || true
}

if ! [[ "$KEEP_DAYS" =~ ^[0-9]+$ ]] || [[ "$KEEP_DAYS" -lt 1 ]]; then
  log "ERROR: BACKUP_KEEP_DAYS must be a positive integer"
  exit 1
fi

if [[ ! -f "$ENV_FILE" ]]; then
  log "ERROR: env file not found: $ENV_FILE"
  exit 1
fi

POSTGRES_USER="$(grep -E '^POSTGRES_USER=' "$ENV_FILE" | cut -d= -f2- || true)"
POSTGRES_DB="$(grep -E '^POSTGRES_DB=' "$ENV_FILE" | cut -d= -f2- || true)"
POSTGRES_USER="${POSTGRES_USER:-loyalty}"
POSTGRES_DB="${POSTGRES_DB:-loyalty}"

umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

STAMP="$(date -u +%Y%m%d-%H%M%S)"
TMP_FILE="$BACKUP_DIR/.loyalty-${STAMP}.dump.tmp"
DUMP_FILE="$BACKUP_DIR/loyalty-${STAMP}.dump"
COMPOSE=(docker compose -p "$COMPOSE_PROJECT" -f "$COMPOSE_FILE" --env-file "$ENV_FILE")

cleanup() {
  rm -f -- "$TMP_FILE"
}
trap cleanup EXIT

log "Starting loyalty PostgreSQL backup -> $DUMP_FILE"
if ! "${COMPOSE[@]}" exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > "$TMP_FILE"; then
  log "ERROR: pg_dump failed; removing incomplete temp dump"
  exit 1
fi

chmod 600 "$TMP_FILE"
if [[ ! -s "$TMP_FILE" ]]; then
  log "ERROR: dump is empty"
  exit 1
fi

if ! "${COMPOSE[@]}" exec -T postgres pg_restore --list < "$TMP_FILE" >/dev/null; then
  log "ERROR: dump failed pg_restore --list verification"
  exit 1
fi

mv -f -- "$TMP_FILE" "$DUMP_FILE"
chmod 600 "$DUMP_FILE"
log "Backup verified: $DUMP_FILE ($(stat -c%s "$DUMP_FILE") bytes)"

# Retention: prune only loyalty-*.dump files older than KEEP_DAYS.
PRUNED=0
while IFS= read -r old; do
  [[ -z "$old" ]] && continue
  rm -f -- "$old"
  PRUNED=$((PRUNED + 1))
done < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'loyalty-*.dump' -mtime +"$KEEP_DAYS" -print)
if [[ "$PRUNED" -gt 0 ]]; then
  log "Pruned $PRUNED dump(s) older than $KEEP_DAYS days"
fi
log "Backup cycle completed successfully"
