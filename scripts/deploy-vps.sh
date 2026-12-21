#!/usr/bin/env bash
# Loyalty Coin Platform — VPS deploy helper.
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

  echo "+ pg_dump -U <POSTGRES_USER> -d <POSTGRES_DB> -Fc > $DUMP_FILE"
  "${COMPOSE[@]}" exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > "$DUMP_FILE"
  ls -lh "$DUMP_FILE"
  echo "+ pg_restore --list < $DUMP_FILE | head -n 20"
  "${COMPOSE[@]}" exec -T postgres pg_restore --list < "$DUMP_FILE" | head -n 20
else
  echo "+ POSTGRES_USER=\$(grep -E '^POSTGRES_USER=' $ENV_FILE | cut -d= -f2- || echo loyalty)"
  echo "+ POSTGRES_DB=\$(grep -E '^POSTGRES_DB=' $ENV_FILE | cut -d= -f2- || echo loyalty)"
  echo "+ DUMP_FILE=${DEPLOY_DIR}/pre-deploy-\$(date +%F-%H%M).dump"
  echo "+ ${COMPOSE[*]} exec -T postgres pg_dump -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -Fc > \"\$DUMP_FILE\""
  echo "+ ls -lh \"\$DUMP_FILE\""
  echo "+ ${COMPOSE[*]} exec -T postgres pg_restore --list < \"\$DUMP_FILE\" | head -n 20"
fi

echo "=== C. Update Code ==="
run git fetch origin
run git checkout "$COMMIT_REF"
run git log -1 --oneline

echo "=== D. Migrate Database ==="
run "${COMPOSE[@]}" run --rm --entrypoint npx backend prisma migrate status
run "${COMPOSE[@]}" run --rm --entrypoint npx backend prisma migrate deploy

if [[ "$EXECUTE" -eq 1 ]]; then
  echo "+ Checking coin_wallets.activated_at IS NULL count (must be 0)"
  "${COMPOSE[@]}" exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    -c "SELECT count(*) FROM coin_wallets WHERE activated_at IS NULL;"
else
  echo "+ ${COMPOSE[*]} exec -T postgres psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -c \"SELECT count(*) FROM coin_wallets WHERE activated_at IS NULL;\""
fi

echo "=== E. Rebuild and Recreate backend & web ==="
run "${COMPOSE[@]}" up -d --build backend web
run "${COMPOSE[@]}" ps

echo "=== F. Verification ==="
run curl -s https://loyalty.oneco.solutions/api/v1/health
run "${COMPOSE[@]}" logs --tail=100 backend
