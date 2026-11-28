#!/usr/bin/env bash
# Fault-injection regression tests: no Docker daemon or production resources needed.
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
work=$(mktemp -d)
trap '[[ -n "${KEEP:-}" ]] || rm -rf -- "$work"' EXIT
mkdir -p "$work/bin"
# A fake docker: records every call, answers health checks per scenario, never touches Docker.
cat > "$work/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "$ATRIGRID_ROOT/commands"
tag_in_run() { grep "^$1=" "$ATRIGRID_ROOT/.deploy.run.env" | cut -d= -f2; }
case "$1" in
  login|exec|image) exit 0 ;;
  inspect)
    id="${*: -1}"
    if [[ "$*" == *Running* ]]; then echo true; exit 0; fi
    case "$id" in
      c-api-blue|c-api-green)
        [[ "$SCENARIO" == api_unhealthy ]] && { echo unhealthy; exit 0; } ;;
      c-ingestion)
        [[ "$SCENARIO" == ingestion_unhealthy && "$(cat "$ATRIGRID_ROOT/ingestion")" == "$NEW_SHA" ]] && { echo unhealthy; exit 0; } ;;
    esac
    echo healthy; exit 0 ;;
  compose) ;;
  *) exit 0 ;;
esac
# Skip "compose --env-file A --env-file B -f F --profile x --profile y --profile z".
shift 13
case "$1" in
  ps) echo "c-${*: -1}" ;;
  pull) [[ "$SCENARIO" != pull_failure ]] ;;
  run) [[ "$SCENARIO" != migration_failure || "$*" != *migrate* ]] ;;
  up) [[ "${*: -1}" == ingestion ]] && tag_in_run INGESTION_TAG > "$ATRIGRID_ROOT/ingestion"; exit 0 ;;
esac
MOCK
chmod +x "$work/bin/docker"
export PATH="$work/bin:$PATH"
export NEW_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
OLD_SHA=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
export HEALTH_TIMEOUT=2 DRAIN_SECONDS=0
live() { grep "^$1=" "$ATRIGRID_ROOT/.deploy.env" | cut -d= -f2; }
for SCENARIO in first success pull_failure migration_failure api_unhealthy ingestion_unhealthy; do
  export SCENARIO ATRIGRID_ROOT="$work/$SCENARIO"
  mkdir -p "$ATRIGRID_ROOT"
  touch "$ATRIGRID_ROOT/.env"
  ln -s "$REPO_ROOT/deploy" "$ATRIGRID_ROOT/deploy"
  if [[ "$SCENARIO" != first ]]; then
    printf 'ACTIVE=blue\nBLUE_TAG=%s\nGREEN_TAG=unused\nINGESTION_TAG=%s\nSITE_TAG=%s\nMIGRATE_TAG=%s\n' \
      "$OLD_SHA" "$OLD_SHA" "$OLD_SHA" "$OLD_SHA" > "$ATRIGRID_ROOT/.deploy.env"
    cp "$ATRIGRID_ROOT/.deploy.env" "$ATRIGRID_ROOT/before"
  fi
  result=0
  bash "$ATRIGRID_ROOT/deploy/scripts/deploy.sh" "$NEW_SHA" > "$ATRIGRID_ROOT/output" 2>&1 || result=$?
  commands="$ATRIGRID_ROOT/commands"
  case "$SCENARIO" in
    first)
      [[ "$result" == 0 && $(live ACTIVE) == blue && $(live BLUE_TAG) == "$NEW_SHA" && $(live INGESTION_TAG) == "$NEW_SHA" ]]
      if grep -q 'rm -sf api-' "$commands"; then exit 1; fi ;;
    success)
      [[ "$result" == 0 && $(live ACTIVE) == green && $(live GREEN_TAG) == "$NEW_SHA" && $(live INGESTION_TAG) == "$NEW_SHA" ]]
      # The new slot was healthy before the old one was drained, and drained before it was stopped.
      new_up=$(grep -n 'force-recreate api-green' "$commands" | cut -d: -f1)
      drain=$(grep -n 'exec c-api-blue touch /tmp/drain' "$commands" | cut -d: -f1)
      stop=$(grep -n 'rm -sf api-blue' "$commands" | cut -d: -f1)
      (( new_up < drain && drain < stop )) ;;
    pull_failure|migration_failure)
      [[ "$result" != 0 ]] && cmp -s "$ATRIGRID_ROOT/before" "$ATRIGRID_ROOT/.deploy.env"
      if grep -q -E 'force-recreate api-green|up -d --no-deps ingestion' "$commands"; then exit 1; fi ;;
    api_unhealthy)
      [[ "$result" != 0 ]] && cmp -s "$ATRIGRID_ROOT/before" "$ATRIGRID_ROOT/.deploy.env"
      grep -q 'rm -sf api-green' "$commands"
      if grep -q -E 'c-api-blue touch|rm -sf api-blue|run --rm site' "$commands"; then exit 1; fi ;;
    ingestion_unhealthy)
      [[ "$result" != 0 && $(live ACTIVE) == green && $(live INGESTION_TAG) == "$OLD_SHA" ]]
      grep -q 'Ingestion rolled back' "$ATRIGRID_ROOT/output"
      [[ $(cat "$ATRIGRID_ROOT/ingestion") == "$OLD_SHA" ]] ;;
  esac
  # A deploy never recreates the data services or tears the stack down.
  if grep -E 'down|--remove-orphans|force-recreate (postgres|timescaledb|redis|mqtt|chirpstack|caddy)' "$commands"; then exit 1; fi
  if [[ "$SCENARIO" != pull_failure ]]; then
    grep -q 'up -d --no-recreate postgres timescaledb redis mqtt chirpstack chirpstack-rest-api chirpstack-gateway-bridge caddy' "$commands"
  fi
  echo "PASS: deploy $SCENARIO"
done
export ATRIGRID_ROOT="$work/locked"
mkdir -p "$ATRIGRID_ROOT"; touch "$ATRIGRID_ROOT/.env"
exec 8>"$ATRIGRID_ROOT/deploy.lock"
flock -n 8
if bash "$REPO_ROOT/deploy/scripts/deploy.sh" "$NEW_SHA" > "$ATRIGRID_ROOT/output" 2>&1; then exit 1; fi
grep -q 'Another deployment is running' "$ATRIGRID_ROOT/output"
[[ ! -e "$ATRIGRID_ROOT/commands" ]]
echo 'PASS: concurrent deployment rejected'
if bash "$REPO_ROOT/deploy/scripts/deploy.sh" 'main; echo unsafe' >/dev/null 2>&1; then exit 1; fi
echo 'PASS: invalid SHA rejected'

# Backup failures must never claim a completed pair or prune the last good dump.
cat > "$work/bin/aws" <<'MOCK'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$AQ_ROOT/uploads"
[[ "$SCENARIO" != upload_failure ]]
MOCK
cat > "$work/bin/docker" <<'MOCK'
#!/usr/bin/env bash
case "$1" in
  compose) echo fixture-container ;;
  exec) [[ "$SCENARIO" != dump_failure ]] || exit 1; printf 'fixture dump\n' ;;
  inspect) printf 'postgres:18-alpine sha256:fixture\n' ;;
esac
MOCK
chmod +x "$work/bin/aws" "$work/bin/docker"
for SCENARIO in success missing_config dump_failure upload_failure; do
  export SCENARIO ATRIGRID_ROOT="$work/backup-$SCENARIO" AQ_ROOT="$work/backup-$SCENARIO"
  backup_dir="$ATRIGRID_ROOT/backups"
  mkdir -p "$backup_dir"
  cat > "$AQ_ROOT/.env" <<'ENV'
APP_DB_USERNAME=atrigrid
APP_DB_NAME=atrigrid
TSDB_USERNAME=atrigrid
TSDB_NAME=telemetry
BACKUP_S3_BUCKET=test-bucket
BACKUP_S3_ENDPOINT=https://storage.example.test
AWS_ACCESS_KEY_ID=test-key
AWS_SECRET_ACCESS_KEY=test-secret
ENV
  if [[ "$SCENARIO" == missing_config ]]; then sed -i '/BACKUP_S3_BUCKET/d' "$AQ_ROOT/.env"; fi
  touch -d '2000-01-01' "$backup_dir/previous.dump"
  result=0
  bash "$REPO_ROOT/deploy/backups/backup-logical.sh" "$backup_dir" > "$AQ_ROOT/output" 2>&1 || result=$?
  if [[ "$SCENARIO" == success ]]; then
    [[ "$result" == 0 && $(wc -l < "$AQ_ROOT/uploads") == 7 ]]
    [[ ! -f "$backup_dir/previous.dump" ]]
    grep -q 'exit=0' "$backup_dir/last-run.status"
    grep -q '.complete' "$AQ_ROOT/uploads"
  else
    [[ "$result" != 0 && -f "$backup_dir/previous.dump" ]]
    if grep -q 'exit=0' "$backup_dir/last-run.status"; then exit 1; fi
    if [[ -e "$AQ_ROOT/uploads" ]] && grep -q '.complete' "$AQ_ROOT/uploads"; then exit 1; fi
  fi
  echo "PASS: backup $SCENARIO"
done
