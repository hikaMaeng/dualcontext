#!/usr/bin/env bash
# Runs as `appuser` (through the one sudo rule). Restores upstream's
# environment and hands over to upstream's own entrypoint unchanged.
set -euo pipefail

. /opt/crawler/upstream.env
export HOME=/home/crawler
# Loopback only: the sole caller is the Node server in this container.
export CRAWL4AI_PORT=11235
export GUNICORN_BIND=127.0.0.1:11235
export CRAWL4AI_NO_CLOUD_NOTICE="${CRAWL4AI_NO_CLOUD_NOTICE:-1}"

# Under memory pressure the kernel must take the browser before the database.
echo 800 > /proc/self/oom_score_adj 2>/dev/null || true

# A previous run that died hard leaves redis/gunicorn/chromium holding ports and
# memory. kill(-1) reaches only this account's other processes.
kill -KILL -- -1 2>/dev/null || true

# supervisord reopens /dev/stdout and /dev/stderr by path, which fails on the
# container's log pipes (owned by `postgres`). Give it pipes this account owns.
cd /app
exec bash entrypoint.sh > >(exec cat) 2> >(exec cat >&2)
