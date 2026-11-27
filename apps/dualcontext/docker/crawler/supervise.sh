#!/usr/bin/env bash
# Runs as `postgres`. Keeps the crawler running and restarts it with backoff: a
# crawler crash must not take the database and the server down with it.
set -uo pipefail

child=""
stop() {
  if [[ -n "$child" ]]; then
    kill -TERM "$child" 2>/dev/null
    wait "$child" 2>/dev/null
  fi
  exit 0
}
trap stop TERM INT

delay=1
while true; do
  started=$SECONDS
  # setsid: sudo ignores signals sent from its own process group.
  setsid sudo -n -u appuser /opt/dualcontext/crawler/start.sh &
  child=$!
  wait "$child"
  code=$?
  child=""
  (( SECONDS - started > 60 )) && delay=1
  echo "crawler: exited with $code, restarting in ${delay}s" >&2
  sleep "$delay" &
  wait $!
  delay=$(( delay * 2 > 30 ? 30 : delay * 2 ))
done
