#!/usr/bin/env bash
# WAFA Platform — VPS deploy helper.
# Defaults to DRY-RUN (prints commands without executing).
# Pass --execute to run commands on the VPS.
# Never prints .env.prod secrets or touches other VPS sites.

set -euo pipefail

DEPLOY_DIR="${DEPLOY_DIR:-/opt/loyalty}"
COMPOSE_PROJECT="${COMPOSE_PROJECT:-loyalty}"
# The live VPS stack is defined by docker-compose.vps.yml, which exists ONLY
# on the server (untracked). Never default to docker-compose.prod.yml here:
# compose treats it as a different config and would replace the live postgres
# container with one on an empty volume, taking the database offline.
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.vps.yml}"
ENV_FILE="${ENV_FILE:-.env.prod}"
TARGET_COMMIT="${TARGET_COMMIT:-}"
KEEP_DEPLOY_DUMPS="${KEEP_DEPLOY_DUMPS:-10}"
HEALTH_URL="${HEALTH_URL:-https://loyalty.oneco.solutions/api/v1/health}"
HEALTH_ATTEMPTS="${HEALTH_ATTEMPTS:-12}"
HEALTH_DELAY_SECONDS="${HEALTH_DELAY_SECONDS:-3}"
EXECUTE=0

usage() {
  cat <<'EOF'
Usage: scripts/deploy-vps.sh [--commit <sha>] [--execute]

Options:
  --commit <sha>   Exact git commit hash to deploy (required with --execute)
  --execute        Execute commands instead of printing them (default: dry-run)
  -h, --help       Show this help

Environment overrides:
  DEPLOY_DIR       Default: /opt/loyalty
  COMPOSE_PROJECT  Default: loyalty
  COMPOSE_FILE     Default: docker-compose.vps.yml (server-local live stack file)
  ENV_FILE         Default: .env.prod
  KEEP_DEPLOY_DUMPS Default: 10 (newest pre-deploy-*.dump files kept)
  HEALTH_URL       Default: https://loyalty.oneco.solutions/api/v1/health
  HEALTH_ATTEMPTS  Default: 12
  HEALTH_DELAY_SECONDS Default: 3
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --commit)
      TARGET_COMMIT="${2:-}"
      shift 2
      ;;
    --execute)
      EXECUTE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

run() {
  echo "+ $*"
  if [[ "$EXECUTE" -eq 1 ]]; then
    "$@"
  fi
}

if [[ "$EXECUTE" -eq 0 ]]; then
  echo "[DRY-RUN] Printing commands only. Re-run with --execute to run."
fi

if [[ "$EXECUTE" -eq 1 && -z "$TARGET_COMMIT" ]]; then
  echo "Error: --commit <sha> is required when using --execute." >&2
  exit 1
fi
if ! [[ "$KEEP_DEPLOY_DUMPS" =~ ^[0-9]+$ ]] || [[ "$KEEP_DEPLOY_DUMPS" -lt 1 ]]; then
  echo "Error: KEEP_DEPLOY_DUMPS must be a positive integer." >&2
  exit 1
fi
if ! [[ "$HEALTH_ATTEMPTS" =~ ^[0-9]+$ ]] || [[ "$HEALTH_ATTEMPTS" -lt 1 ]]; then
  echo "Error: HEALTH_ATTEMPTS must be a positive integer." >&2
  exit 1
fi
if ! [[ "$HEALTH_DELAY_SECONDS" =~ ^[0-9]+$ ]]; then
  echo "Error: HEALTH_DELAY_SECONDS must be a non-negative integer." >&2
  exit 1
fi

COMMIT_REF="${TARGET_COMMIT:-<EXACT_COMMIT_HASH>}"
COMPOSE=(docker compose -p "$COMPOSE_PROJECT" -f "$COMPOSE_FILE" --env-file "$ENV_FILE")

echo "=== A. Pre-checks ==="
run cd "$DEPLOY_DIR"
run df -h
run docker ps
run git rev-parse HEAD
run git log -1 --oneline
run "${COMPOSE[@]}" ps

echo "=== B. Database Backup ==="
if [[ "$EXECUTE" -eq 1 ]]; then
  if [[ ! -f "$ENV_FILE" ]]; then
    echo "Error: $ENV_FILE not found in $DEPLOY_DIR" >&2
    exit 1
  fi
  POSTGRES_USER="$(grep -E '^POSTGRES_USER=' "$ENV_FILE" | cut -d= -f2- || true)"
  POSTGRES_DB="$(grep -E '^POSTGRES_DB=' "$ENV_FILE" | cut -d= -f2- || true)"
  POSTGRES_USER="${POSTGRES_USER:-loyalty}"
  POSTGRES_DB="${POSTGRES_DB:-loyalty}"
  DUMP_FILE="${DEPLOY_DIR}/pre-deploy-$(date +%F-%H%M).dump"

  echo "+ (umask 077; pg_dump -U <POSTGRES_USER> -d <POSTGRES_DB> -Fc > $DUMP_FILE)"
  (umask 077; "${COMPOSE[@]}" exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > "$DUMP_FILE")
  chmod 600 "$DUMP_FILE"
  if [[ ! -s "$DUMP_FILE" ]]; then
    echo "Error: backup dump is missing or empty: $DUMP_FILE" >&2
    rm -f -- "$DUMP_FILE"
    exit 1
  fi
  ls -lh "$DUMP_FILE"
  echo "+ pg_restore --list < $DUMP_FILE >/dev/null"
  if ! "${COMPOSE[@]}" exec -T postgres pg_restore --list < "$DUMP_FILE" >/dev/null; then
    echo "Error: backup dump failed pg_restore --list verification: $DUMP_FILE" >&2
    exit 1
  fi

  echo "+ Pruning old deploy dumps (keeping newest ${KEEP_DEPLOY_DUMPS} pre-deploy-*.dump files)"
  while IFS= read -r old_dump; do
    [[ -z "$old_dump" || "$old_dump" == "$DUMP_FILE" ]] && continue
    echo "+ rm -f -- $old_dump"
    rm -f -- "$old_dump"
  done < <(
    find "$DEPLOY_DIR" -maxdepth 1 -type f -name 'pre-deploy-*.dump' -printf '%T@ %p\n' \
      | sort -rn \
      | tail -n +"$((KEEP_DEPLOY_DUMPS + 1))" \
      | cut -d' ' -f2-
  )
else
  echo "+ POSTGRES_USER=\$(grep -E '^POSTGRES_USER=' $ENV_FILE | cut -d= -f2- || echo loyalty)"
  echo "+ POSTGRES_DB=\$(grep -E '^POSTGRES_DB=' $ENV_FILE | cut -d= -f2- || echo loyalty)"
  echo "+ DUMP_FILE=${DEPLOY_DIR}/pre-deploy-\$(date +%F-%H%M).dump"
  echo "+ (umask 077; ${COMPOSE[*]} exec -T postgres pg_dump -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -Fc > \"\$DUMP_FILE\")"
  echo "+ chmod 600 \"\$DUMP_FILE\""
  echo "+ ls -lh \"\$DUMP_FILE\""
  echo "+ ${COMPOSE[*]} exec -T postgres pg_restore --list < \"\$DUMP_FILE\" >/dev/null"
  echo "+ prune pre-deploy-*.dump files older than newest ${KEEP_DEPLOY_DUMPS} in $DEPLOY_DIR"
fi

echo "=== C. Update Code ==="
run git fetch origin
run git checkout "$COMMIT_REF"
run git log -1 --oneline

echo "=== D. Migrate Database ==="
if [[ "$EXECUTE" -eq 1 ]]; then
  echo "+ Check coin_wallets activation invariants (flag only activated_at IS NULL AND balance >= redeem_activation_coins)"
  WALLET_COUNTS="$("${COMPOSE[@]}" exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA -F '|' -c "
    SELECT
      count(*) FILTER (WHERE w.activated_at IS NULL AND w.balance >= r.redeem_activation_coins) AS needs_attention,
      count(*) FILTER (WHERE w.activated_at IS NULL AND (r.redeem_activation_coins IS NULL OR w.balance < r.redeem_activation_coins)) AS locked_join_bonus
    FROM coin_wallets w
    LEFT JOIN coin_rules r ON r.business_id = w.business_id;
  ")"
  IFS='|' read -r WALLET_NEEDS_ATTENTION WALLET_LOCKED <<< "$WALLET_COUNTS"
  echo "coin_wallets activation: needs_attention=${WALLET_NEEDS_ATTENTION:-unknown}; locked_join_bonus=${WALLET_LOCKED:-unknown} (informational: expected when join bonus is below threshold)"
  if [[ "${WALLET_NEEDS_ATTENTION:-1}" != "0" ]]; then
    echo "Error: found coin_wallets with activated_at IS NULL AND balance >= redeem_activation_coins; investigate before deploying." >&2
    exit 1
  fi
else
  echo "+ ${COMPOSE[*]} exec -T postgres psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -c \"SELECT count(*) FILTER (WHERE w.activated_at IS NULL AND w.balance >= r.redeem_activation_coins) AS needs_attention, count(*) FILTER (WHERE w.activated_at IS NULL AND (r.redeem_activation_coins IS NULL OR w.balance < r.redeem_activation_coins)) AS locked_join_bonus FROM coin_wallets w LEFT JOIN coin_rules r ON r.business_id = w.business_id;\""
fi
run "${COMPOSE[@]}" run --rm --entrypoint npx backend prisma migrate status
run "${COMPOSE[@]}" run --rm --entrypoint npx backend prisma migrate deploy

echo "=== E. Rebuild and Recreate backend & web ==="
run "${COMPOSE[@]}" up -d --build backend web
run "${COMPOSE[@]}" ps

echo "=== F. Verification ==="
if [[ "$EXECUTE" -eq 1 ]]; then
  HEALTH_OK=0
  for attempt in $(seq 1 "$HEALTH_ATTEMPTS"); do
    if HEALTH_BODY="$(curl -fsS --max-time 10 "$HEALTH_URL" 2>/dev/null)" \
      && grep -Eq '"status"[[:space:]]*:[[:space:]]*"ok"' <<< "$HEALTH_BODY"; then
      echo "$HEALTH_BODY"
      HEALTH_OK=1
      break
    fi
    echo "Health check attempt ${attempt}/${HEALTH_ATTEMPTS} failed; retrying in ${HEALTH_DELAY_SECONDS}s..." >&2
    sleep "$HEALTH_DELAY_SECONDS"
  done
  if [[ "$HEALTH_OK" -ne 1 ]]; then
    echo "Error: health check failed after ${HEALTH_ATTEMPTS} attempts: $HEALTH_URL" >&2
    exit 1
  fi
else
  echo "+ curl -fsS --max-time 10 --retry $((HEALTH_ATTEMPTS - 1)) --retry-delay $HEALTH_DELAY_SECONDS --retry-connrefused $HEALTH_URL"
fi
run "${COMPOSE[@]}" logs --tail=100 backend
