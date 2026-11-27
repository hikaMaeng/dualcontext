#!/usr/bin/env bash
# Supervises the single container: PostgreSQL, then the crawler, then Node.
# PostgreSQL or Node exiting stops the container with that exit code. The
# crawler is restarted in place by crawler/supervise.sh instead.
set -euo pipefail

DATA_ROOT="${DUALCONTEXT_DATA_DIR:-/data}"
PGDATA="$DATA_ROOT/pgdata"
SOCKET_DIR=/var/run/postgresql
DB_NAME=dualcontext

mkdir -p "$PGDATA"
# The crawler account must not reach the volume (database, workspace sources).
chmod 0750 "$DATA_ROOT"

if [[ ! -s "$PGDATA/PG_VERSION" ]]; then
  echo "entrypoint: initializing database cluster in $PGDATA" >&2
  initdb -D "$PGDATA" -U postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8 >&2
fi

# No TCP listener, and a socket only this account can open (the cluster uses
# trust authentication, and the crawler shares the network namespace).
postgres -D "$PGDATA" \
  -c listen_addresses= \
  -c unix_socket_directories="$SOCKET_DIR" \
  -c unix_socket_permissions=0700 &
pg_pid=$!

for _ in $(seq 1 60); do
  pg_isready -q -h "$SOCKET_DIR" && break
  kill -0 "$pg_pid" 2>/dev/null || { echo "entrypoint: postgres exited during start" >&2; exit 1; }
  sleep 1
done
pg_isready -q -h "$SOCKET_DIR" || { echo "entrypoint: postgres not ready" >&2; exit 1; }

psql -h "$SOCKET_DIR" -U postgres -d postgres -tAc "select 1 from pg_database where datname='$DB_NAME'" | grep -q 1 \
  || createdb -h "$SOCKET_DIR" -U postgres "$DB_NAME"
for sql in /opt/dualcontext/initdb/*.sql; do
  psql -h "$SOCKET_DIR" -U postgres -d "$DB_NAME" -v ON_ERROR_STOP=1 -q -f "$sql" >&2
done

# Shared secret between the crawler and the server, new on every start unless
# one is configured.
export CRAWL4AI_API_TOKEN="${CRAWL4AI_API_TOKEN:-$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')}"
/opt/dualcontext/crawler/supervise.sh &
crawler_pid=$!

DUALCONTEXT_CRAWLER_TOKEN="$CRAWL4AI_API_TOKEN" node /opt/dualcontext/dist/server/index.js &
node_pid=$!

shutdown() {
  kill -TERM "$crawler_pid" 2>/dev/null || true
  kill -TERM "$node_pid" 2>/dev/null || true
  wait "$node_pid" 2>/dev/null || true
  # SIGINT is PostgreSQL's fast shutdown.
  kill -INT "$pg_pid" 2>/dev/null || true
  wait "$pg_pid" 2>/dev/null || true
  wait "$crawler_pid" 2>/dev/null || true
}
trap 'shutdown; exit 0' TERM INT

set +e
wait -n "$pg_pid" "$node_pid"
exit_code=$?
echo "entrypoint: a process exited with $exit_code, shutting down" >&2
shutdown
exit "$exit_code"
