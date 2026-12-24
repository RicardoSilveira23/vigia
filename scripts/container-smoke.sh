#!/bin/sh
# Smoke test of a built image: health answers, a hit counts, the ingest port serves only its
# routes, the process runs as a user other than root, it holds no test helper, and a backup taken
# while running starts.
# Usage: sh scripts/container-smoke.sh <image>
set -eu

image="${1:?usage: sh scripts/container-smoke.sh <image>}"
name="vigia-smoke-$$"
volume="vigia-smoke-$$"
ingest=18080
dash=18081
ua="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"

cleanup() {
  docker rm -f "$name" "$name-restored" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  echo "smoke: $1" >&2
  docker logs "$name" >&2 2>&1 || true
  exit 1
}

# $1 container, $2 seconds: waits until /health answers 200 with a last hit.
wait_for_hit() {
  i=0
  while [ "$i" -lt "$2" ]; do
    body=$(curl -fsS "http://127.0.0.1:$dash/health" 2>/dev/null || true)
    case "$body" in *'"lastHitAt":"'*) return 0 ;; esac
    sleep 1
    i=$((i + 1))
  done
  fail "$1: no counted hit in /health after $2 s"
}

# $1 container name, then docker run options and the image.
run() {
  container=$1
  shift
  # The hardening compose.example.yaml sets.
  docker run -d --name "$container" --read-only --tmpfs /tmp -v "$volume:/data" \
    --cap-drop ALL --security-opt no-new-privileges:true \
    -e VIGIA_INGEST_ORIGIN=https://count.example.com \
    -p "127.0.0.1:$ingest:8080" -p "127.0.0.1:$dash:8081" "$@" >/dev/null
}

docker volume create "$volume" >/dev/null

run "$name" "$image"

i=0
until curl -fsS "http://127.0.0.1:$dash/health" >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -lt 30 ] || fail "/health did not answer"
  sleep 1
done
echo "smoke: /health answers"

[ "$(docker exec "$name" id -u)" != 0 ] || fail "the process runs as root"

helpers=$(docker exec "$name" find /app/src -name "*.test.ts" -o -name testing -o -name "test-*") ||
  fail "the files of the image could not be listed"
[ -z "$helpers" ] || fail "the image holds test helpers"
echo "smoke: no test helper in the image"

# Add site, as the dashboard's form posts it from its own origin.
status=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$dash/add" \
  -H "Origin: http://127.0.0.1:$dash" -H "Content-Type: application/x-www-form-urlencoded" \
  --data 'host=example.com')
[ "$status" = 303 ] || fail "Add site got $status"
# The ingest listener reloads its sites once a second.
sleep 2

status=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$ingest/count" \
  -H "Origin: https://example.com" -H "User-Agent: $ua" -H "Content-Type: text/plain" \
  --data 'p=https%3A%2F%2Fexample.com%2F&t=&r=&w=1280')
[ "$status" = 204 ] || fail "a hit got $status"
wait_for_hit "$name" 10
echo "smoke: a hit counts"

status=$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:$ingest/health")
[ "$status" = 404 ] || fail "the ingest port answered /health with $status"
status=$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:$ingest/")
[ "$status" = 404 ] || fail "the ingest port answered / with $status"
echo "smoke: the ingest port serves only its routes"

# Hits are written once a second; the backup holds what is written.
sleep 2
docker exec "$name" bun run backup /data/backup.db >/dev/null || fail "the backup failed"
docker rm -f "$name" >/dev/null
run "$name-restored" -e VIGIA_STORE=/data/backup.db "$image"
name="$name-restored"
wait_for_hit "$name" 30
echo "smoke: started from the backup with its hit"
