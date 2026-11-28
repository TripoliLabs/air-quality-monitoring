#!/usr/bin/env bash
# Deploys one version with no downtime. Run on the server by the deploy workflow:
#
#   GHCR_USER=user deploy.sh <full-commit-sha>     (registry token on stdin, optional)
#
# 1. Starts anything that is not running yet (databases, broker, ChirpStack, Caddy).
#    Running ones are never recreated, so a deploy never restarts them. Caddy is reloaded
#    (no connection dropped) so a changed Caddyfile applies before the switch.
# 2. Runs database migrations. They must work with the API that is still live.
# 3. Starts the new API in the idle slot (blue or green) and waits until it is healthy.
#    Caddy only sends requests to a healthy slot, so the new one gets nothing before then.
#    If it never becomes healthy it is removed, the live API carries on, and the job fails.
# 4. Publishes the new website files. Old hashed files stay, so open tabs keep working.
# 5. Drains the old API (its /health/ready turns 503, Caddy stops choosing it), waits, stops it.
# 6. Replaces ingestion. Uplinks wait in Mosquitto meanwhile. If the new one is not
#    healthy, the previous version is started again and the job fails.
#
# /opt/atrigrid/.deploy.env records which slot is live and which version each part runs.
# Run by hand on the server, `docker compose` needs both env files:
#   docker compose --env-file .env --env-file .deploy.env -f deploy/compose/docker-compose.prod.yml \
#     --profile blue --profile green ps
set -euo pipefail
umask 077

TAG="${1:?usage: deploy.sh <full-commit-sha>}"
[[ "$TAG" =~ ^[0-9a-f]{40}$ ]] || { echo 'Expected a full lowercase commit SHA.' >&2; exit 1; }
ROOT="${ATRIGRID_ROOT:-/opt/atrigrid}"
DRAIN_SECONDS="${DRAIN_SECONDS:-6}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}"
COMPOSE_FILE="${COMPOSE_FILE:-$ROOT/deploy/compose/docker-compose.prod.yml}"
ENV_FILE="$ROOT/.env"
# What is live. Only written once a step has succeeded, so a failed deploy leaves it as it was.
STATE_FILE="$ROOT/.deploy.env"
# What this run is deploying; Compose reads the image tags from here.
RUN_FILE="$ROOT/.deploy.run.env"

test -r "$ENV_FILE" || { echo "$ENV_FILE is missing; run setup-production-secrets.sh first." >&2; exit 1; }

exec 9>"$ROOT/deploy.lock"
flock -n 9 || { echo 'Another deployment is running.' >&2; exit 1; }

# A throwaway Docker config, so the registry token never stays on the server.
export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d)
trap 'rm -rf -- "$DOCKER_CONFIG"' EXIT
if [[ -n "${GHCR_USER:-}" && "${SKIP_PULL:-}" != 1 ]]; then
  docker login ghcr.io --username "$GHCR_USER" --password-stdin >/dev/null
fi

ACTIVE='' BLUE_TAG=unused GREEN_TAG=unused INGESTION_TAG=unused SITE_TAG=unused MIGRATE_TAG=unused
# shellcheck source=/dev/null
[[ -f "$STATE_FILE" ]] && . "$STATE_FILE"
LIVE_INGESTION_TAG="$INGESTION_TAG"

if [[ "$ACTIVE" == blue ]]; then next=green; else next=blue; fi
if [[ "$next" == blue ]]; then BLUE_TAG="$TAG"; else GREEN_TAG="$TAG"; fi
INGESTION_TAG="$TAG" SITE_TAG="$TAG" MIGRATE_TAG="$TAG"

# write_state <file> <active slot> <ingestion tag> <site tag> <migrate tag>
write_state() {
  printf 'ACTIVE=%s\nBLUE_TAG=%s\nGREEN_TAG=%s\nINGESTION_TAG=%s\nSITE_TAG=%s\nMIGRATE_TAG=%s\n' \
    "$2" "$BLUE_TAG" "$GREEN_TAG" "$3" "$4" "$5" > "$1.tmp"
  mv -f "$1.tmp" "$1"
}
write_state "$RUN_FILE" "$ACTIVE" "$INGESTION_TAG" "$SITE_TAG" "$MIGRATE_TAG"

compose() {
  # COMPOSE_OVERRIDE is for rehearsing a deploy locally (see docs/production-deployment.md).
  docker compose --env-file "$ENV_FILE" --env-file "$RUN_FILE" -f "$COMPOSE_FILE" ${COMPOSE_OVERRIDE:+-f "$COMPOSE_OVERRIDE"} \
    --profile blue --profile green --profile tools "$@"
}
container() { compose ps -q "$1" 2>/dev/null | head -n1; }

wait_healthy() {
  local id waited=0
  id="$(container "$1")"
  [[ -n "$id" ]] || return 1
  until [[ "$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null)" == healthy ]]; do
    sleep 2
    waited=$((waited + 2))
    if (( waited >= HEALTH_TIMEOUT )) || [[ "$(docker inspect -f '{{.State.Running}}' "$id" 2>/dev/null)" != true ]]; then
      return 1
    fi
  done
}

abandon_api() {
  echo "api-$next never became healthy. The live API was left untouched." >&2
  compose logs --tail 80 "api-$next" >&2 || true
  compose rm -sf "api-$next" >/dev/null 2>&1 || true
  exit 1
}

compose config --quiet
if [[ "${SKIP_PULL:-}" != 1 ]]; then
  compose pull --quiet "api-$next" ingestion migrate site
fi

# 1. State and front door: started if missing, otherwise left alone.
compose up -d --no-recreate postgres timescaledb redis mqtt chirpstack chirpstack-rest-api chirpstack-gateway-bridge caddy
compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null

# 2. Migrations.
echo "Migrating databases for $TAG"
compose run --rm migrate

# 3. New API in the idle slot.
echo "Starting $TAG in the $next slot"
compose up -d --no-deps --force-recreate "api-$next"
wait_healthy "api-$next" || abandon_api
echo "api-$next is healthy and receiving traffic"

# 4. Website files.
compose run --rm site

# 5. Drain and stop the old API.
if [[ -n "$ACTIVE" ]]; then
  old="$(container "api-$ACTIVE")"
  if [[ -n "$old" ]]; then
    echo "Draining api-$ACTIVE"
    docker exec "$old" touch /tmp/drain || true
    sleep "$DRAIN_SECONDS"
    compose rm -sf "api-$ACTIVE" >/dev/null
  fi
fi
# The new API and site are live; ingestion still runs the previous version.
write_state "$STATE_FILE" "$next" "$LIVE_INGESTION_TAG" "$SITE_TAG" "$MIGRATE_TAG"

# 6. Ingestion, replaced in place.
compose up -d --no-deps ingestion
if ! wait_healthy ingestion; then
  echo 'New ingestion is not healthy.' >&2
  compose logs --tail 80 ingestion >&2 || true
  if [[ "$LIVE_INGESTION_TAG" != unused && "$LIVE_INGESTION_TAG" != "$TAG" ]]; then
    write_state "$RUN_FILE" "$next" "$LIVE_INGESTION_TAG" "$SITE_TAG" "$MIGRATE_TAG"
    compose up -d --no-deps ingestion
    if wait_healthy ingestion; then
      echo "Ingestion rolled back to $LIVE_INGESTION_TAG." >&2
    else
      echo 'INGESTION ROLLBACK FAILED: operator intervention required.' >&2
    fi
  fi
  exit 1
fi
write_state "$STATE_FILE" "$next" "$INGESTION_TAG" "$SITE_TAG" "$MIGRATE_TAG"

docker image prune -af --filter "until=168h" >/dev/null 2>&1 || true
echo "Deployed $TAG (API in the $next slot)."
