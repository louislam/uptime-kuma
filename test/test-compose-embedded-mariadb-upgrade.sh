#!/usr/bin/env bash
# Checks that the root compose.yaml starts an existing embedded-MariaDB installation and a fresh SQLite one,
# and that its image does not include Chromium.
#
# Steps:
#   1. Create an embedded-MariaDB data directory with the full image (louislam/uptime-kuma:2) and store a marker row.
#   2. Show that the plain 2-slim image cannot start it (mariadbd is not installed).
#   3. Start the same data directory with compose.yaml and read the marker row back.
#   4. Start a fresh SQLite data directory with compose.yaml.
#
# Usage: bash test/test-compose-embedded-mariadb-upgrade.sh
# Needs Docker with Compose v2.17 or later, and free host port 3001.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
FULL_IMAGE="louislam/uptime-kuma:2"
SLIM_IMAGE="$(grep -o 'louislam/uptime-kuma:2-slim@sha256:[0-9a-f]*' "$REPO_DIR/compose.yaml")"
mkdir -p "$REPO_DIR/tmp"
WORK_DIR="$(mktemp -d "$REPO_DIR/tmp/compose-upgrade.XXXXXX")"
PROJECT="kuma-upgrade-test-$$"
MARKER="upgrade-marker-$$"

cp "$REPO_DIR/compose.yaml" "$WORK_DIR/compose.yaml"

compose() {
    docker compose --project-directory "$WORK_DIR" -p "$PROJECT" "$@"
}

cleanup() {
    docker rm -f "$PROJECT-full" "$PROJECT-slim" >/dev/null 2>&1 || true
    compose down --remove-orphans >/dev/null 2>&1 || true
    docker run --rm -v "$WORK_DIR:/work" --entrypoint sh "$FULL_IMAGE" -c "rm -rf /work/data" >/dev/null 2>&1 || true
    rm -rf "$WORK_DIR"
}
trap cleanup EXIT

fail() {
    echo "FAIL: $*" >&2
    exit 1
}

# The main server answers /api/entry-page with "entryPage"; the database setup page answers "setup-database".
wait_for_app() {
    local container="$1"
    for _ in $(seq 1 90); do
        if curl -fsS http://127.0.0.1:3001/api/entry-page 2>/dev/null | grep '"entryPage"' >/dev/null; then
            return 0
        fi
        if [ "$(docker inspect -f '{{.State.Running}}' "$container" 2>/dev/null)" != "true" ]; then
            docker logs --tail 50 "$container" >&2 || true
            return 1
        fi
        sleep 2
    done
    docker logs --tail 50 "$container" >&2 || true
    return 1
}

mariadb_query() {
    docker exec "$1" mariadb --socket=/app/data/run/mariadb.sock -u root kuma -N -e "$2"
}

echo "== 1. Create an embedded-MariaDB installation with $FULL_IMAGE"
mkdir -p "$WORK_DIR/data"
docker run -d --name "$PROJECT-full" -p 3001:3001 -e UPTIME_KUMA_DB_TYPE=embedded-mariadb \
    -v "$WORK_DIR/data:/app/data" "$FULL_IMAGE" >/dev/null
wait_for_app "$PROJECT-full" || fail "the full image did not start the embedded MariaDB installation"
mariadb_query "$PROJECT-full" "INSERT INTO setting (\`key\`, value, type) VALUES ('$MARKER', '\"kept\"', 'test')"
docker stop -t 30 "$PROJECT-full" >/dev/null
docker rm "$PROJECT-full" >/dev/null
grep -q '"embedded-mariadb"' "$WORK_DIR/data/db-config.json" || fail "db-config.json does not select embedded-mariadb"
echo "PASS: embedded-MariaDB data directory created"

echo "== 2. Control: the plain 2-slim image cannot start this installation"
docker run -d --name "$PROJECT-slim" -p 3001:3001 -v "$WORK_DIR/data:/app/data" "$SLIM_IMAGE" >/dev/null
found_error=0
for _ in $(seq 1 30); do
    if docker logs "$PROJECT-slim" 2>&1 | grep "mariadbd is not found" >/dev/null; then
        found_error=1
        break
    fi
    sleep 2
done
[ "$found_error" = 1 ] || fail "expected the plain 2-slim image to report that mariadbd is not found"
docker rm -f "$PROJECT-slim" >/dev/null
echo "PASS: plain 2-slim image fails with 'mariadbd is not found'"

echo "== 3. Upgrade: start the same data directory with compose.yaml"
compose up -d --build --quiet-pull
container="$(compose ps -q uptime-kuma)"
wait_for_app "$container" || fail "compose.yaml did not start the existing embedded MariaDB installation"
docker logs "$container" 2>&1 | grep "Embedded MariaDB started" >/dev/null || fail "embedded MariaDB was not started"
[ "$(mariadb_query "$container" "SELECT value FROM setting WHERE \`key\` = '$MARKER'")" = '"kept"' ] ||
    fail "the marker row written before the upgrade is missing"
if docker exec "$container" dpkg-query -W chromium chromium-common >/dev/null 2>&1; then
    fail "the compose.yaml image contains Chromium"
fi
compose down >/dev/null 2>&1
echo "PASS: existing embedded-MariaDB installation started, data kept, no Chromium installed"

echo "== 4. Fresh SQLite installation with compose.yaml"
docker run --rm -v "$WORK_DIR:/work" --entrypoint sh "$FULL_IMAGE" -c "rm -rf /work/data"
mkdir -p "$WORK_DIR/data"
echo '{ "type": "sqlite" }' > "$WORK_DIR/data/db-config.json"
compose up -d
container="$(compose ps -q uptime-kuma)"
wait_for_app "$container" || fail "compose.yaml did not start a fresh SQLite installation"
[ -f "$WORK_DIR/data/kuma.db" ] || fail "kuma.db was not created"
compose down >/dev/null 2>&1
echo "PASS: fresh SQLite installation started"

echo "All compose.yaml upgrade checks passed"
