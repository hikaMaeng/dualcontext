#!/usr/bin/env bash
# Verifies the single-container image with a given Crawl4AI version, in a
# throwaway container (no volume, no published port, the running stack is not
# touched). Run it before changing ARG CRAWL4AI_VERSION. See docs/crawler.md.
#
#   npm run crawler:check              the pinned version
#   npm run crawler:check -- 0.9.6     a candidate
#
# Prints `check name=... status=ok|violation` lines and a final summary line.
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$( cd "$( dirname "${BASH_SOURCE[0]}" )/../../../.." && pwd -P )"

dockerfile=apps/dualcontext/docker/Dockerfile
pinned="$(sed -n 's/^ARG CRAWL4AI_VERSION=//p' "$dockerfile" | tr -d '\r')"
version="${1:-$pinned}"
image="dualcontext-crawler-check:$version"
name="dualcontext-crawler-check-$$"
violations=0
bundle=".docker/crawler-check-smoke.mjs"

emit() {
  echo "check name=$1 status=$2 ${3:-}"
  [[ "$2" == "violation" ]] && violations=$((violations + 1)) || true
}
expect() { # expect <name> <command...>
  local check="$1"; shift
  if "$@" >/dev/null 2>&1; then emit "$check" ok; else emit "$check" violation; fi
}
refute() { # refute <name> <command...>: the command must fail
  local check="$1"; shift
  if "$@" >/dev/null 2>&1; then emit "$check" violation; else emit "$check" ok; fi
}
finish() {
  echo "crawler-check status=$([[ $violations -eq 0 ]] && echo ok || echo violation) violations=$violations version=$version pinned=$pinned"
  [[ $violations -eq 0 ]]
}
cleanup() { docker rm -f -v "$name" >/dev/null 2>&1 || true; rm -f "$bundle"; }
trap cleanup EXIT

services="$(docker compose config --services)"
if [[ "$services" == "dualcontext" ]]; then emit single-container ok; else emit single-container violation "detail=services:$(echo $services)"; fi
if [[ "$(grep -c 'unclecode/crawl4ai:' "$dockerfile")" == "1" && -n "$pinned" ]]; then emit single-version-pin ok; else emit single-version-pin violation; fi

npm exec -- turbo run build --filter=./apps/dualcontext >&2
# The build fails here, with a crawler-contract line, if upstream changed shape.
if ! docker build -f "$dockerfile" --build-arg "CRAWL4AI_VERSION=$version" -t "$image" . >&2; then
  emit image-build violation "detail=see-build-log-above"
  finish
  exit 1
fi
emit image-build ok

docker run -d --name "$name" --init --shm-size 1g --memory 4g "$image" >/dev/null

health=starting
for _ in $(seq 1 180); do
  health="$(docker inspect "$name" --format '{{.State.Health.Status}}')"
  [[ "$health" == "healthy" ]] && break
  sleep 1
done
if [[ "$health" == "healthy" ]]; then
  emit container-healthy ok
else
  emit container-healthy violation "detail=$health"
  docker logs --tail 60 "$name" >&2
  finish
  exit 1
fi

processes() {
  docker exec "$name" bash -c 'for p in /proc/[0-9]*; do echo "$(stat -c %U "$p") $(tr "\0" " " < "$p/cmdline")"; done' 2>/dev/null
}
snapshot="$(processes)"
expect server-user grep -qE '^postgres node /opt/dualcontext/dist/server' <<<"$snapshot"
expect database-user grep -qE '^postgres postgres -D' <<<"$snapshot"
expect crawler-user grep -qE '^appuser .*gunicorn' <<<"$snapshot"

# The crawler account must not reach the database, the volume, or gain rights.
refute crawler-no-db-socket docker exec -u appuser "$name" psql -h /var/run/postgresql -U postgres -d dualcontext -c 'select 1'
refute crawler-no-db-tcp docker exec -u appuser "$name" psql -h 127.0.0.1 -U postgres -d dualcontext -c 'select 1'
refute crawler-no-data-dir docker exec -u appuser "$name" ls /var/lib/postgresql/data
refute crawler-no-sudo docker exec -u appuser "$name" sudo -n -u postgres id
refute server-sudo-only-start docker exec -u postgres "$name" sudo -n -u appuser id
expect korean-search docker exec "$name" psql -U postgres -d dualcontext -v ON_ERROR_STOP=1 -c "select to_tsvector('korean', '형태소 분석 시험')"

mkdir -p .docker
npm exec -- esbuild apps/dualcontext/scripts/crawler-check/smoke.ts --bundle --platform=node --target=node26 --format=esm \
  "--banner:js=import { createRequire } from 'node:module'; const require = createRequire('/opt/dualcontext/');" \
  --log-level=warning "--outfile=$bundle" >&2
run_smoke() {
  docker exec -i "$name" bash -c '
    for p in /proc/[0-9]*; do
      if tr "\0" " " < "$p/cmdline" 2>/dev/null | grep -q "^node /opt/dualcontext/dist/server"; then
        export DUALCONTEXT_CRAWLER_TOKEN="$(tr "\0" "\n" < "$p/environ" | sed -n "s/^DUALCONTEXT_CRAWLER_TOKEN=//p")"
      fi
    done
    exec node --input-type=module -' < "$bundle"
}
if output="$(run_smoke)"; then smoke_ok=1; else smoke_ok=0; fi
echo "$output"
violations=$((violations + $(grep -c 'status=violation' <<<"$output" || true)))
[[ $smoke_ok -eq 0 && "$output" != *status=violation* ]] && emit smoke violation "detail=smoke-did-not-run"

# A crawler that dies hard comes back, and the server stays up meanwhile.
supervisor_pid() { docker exec "$name" cat /tmp/supervisord.pid 2>/dev/null; }
before="$(supervisor_pid)"
docker exec -u appuser "$name" kill -KILL "$before"
expect server-survives-crawler-crash docker exec "$name" curl -fsS --max-time 5 http://127.0.0.1:18081/health
recovered=0
for _ in $(seq 1 90); do
  after="$(supervisor_pid || true)"
  if [[ -n "$after" && "$after" != "$before" ]] && docker exec "$name" /opt/dualcontext/healthcheck.sh >/dev/null 2>&1; then
    recovered=1
    break
  fi
  sleep 1
done
if [[ $recovered -eq 1 ]]; then emit crawler-restarts ok "detail=pid:$before->$after"; else emit crawler-restarts violation; docker logs --tail 40 "$name" >&2; fi
sleep 5
redis_count="$(processes | grep -c '^appuser /usr/bin/redis-server' || true)"
if [[ "$redis_count" == "1" ]]; then emit no-orphan-processes ok; else emit no-orphan-processes violation "detail=redis_processes:$redis_count"; fi

stop_started=$SECONDS
docker stop -t 30 "$name" >/dev/null
exit_code="$(docker inspect "$name" --format '{{.State.ExitCode}}')"
if [[ "$exit_code" == "0" && $((SECONDS - stop_started)) -lt 25 ]]; then
  emit clean-stop ok "detail=seconds:$((SECONDS - stop_started))"
else
  emit clean-stop violation "detail=exit:$exit_code,seconds:$((SECONDS - stop_started))"
fi

finish
