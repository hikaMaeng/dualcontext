#!/usr/bin/env bash
# Image build time, as root, on top of the upstream Crawl4AI image.
#
# Every assumption this service makes about that image is asserted here, so an
# incompatible upstream release fails the build with the reason instead of
# breaking at runtime. See docs/crawler.md.
set -euo pipefail

fail() { echo "crawler-contract: $*" >&2; exit 1; }

codename="$(. /etc/os-release && echo "$VERSION_CODENAME")"
# The existing database cluster sorts text with this release's glibc, and the
# Korean analyzer is compiled on it.
[[ "$codename" == "bookworm" ]] || fail "base moved from Debian bookworm to $codename (database collation and compiled analyzer depend on it)"

for file in /app/entrypoint.sh /app/supervisord.conf /app/server.py; do
  [[ -f "$file" ]] || fail "missing upstream file $file"
done
[[ ! -e /app/dist ]] || fail "upstream now ships /app/dist, which this image uses as a link"
grep -q '^user=appuser' /app/supervisord.conf || fail "supervisord no longer runs its programs as appuser"
grep -q 'GUNICORN_BIND:-' /app/entrypoint.sh || fail "entrypoint no longer honours GUNICORN_BIND; the crawler could listen beyond loopback"
for tool in supervisord redis-server curl setpriv; do
  command -v "$tool" >/dev/null || fail "missing upstream tool $tool"
done

id appuser >/dev/null 2>&1 || fail "no appuser account"
[[ "$(id -u appuser)" == "999" && "$(id -g appuser)" == "999" ]] || fail "appuser is no longer uid/gid 999 (the database volume is owned by 999)"
upstream_home="$(getent passwd appuser | cut -d: -f6)"
browsers="$upstream_home/.cache/ms-playwright"
[[ -d "$browsers" ]] || fail "Playwright browsers not found in $browsers"

# Upstream's runtime environment, replayed by start.sh because sudo resets it.
# Captured, not listed, so new upstream variables follow automatically.
mkdir -p /opt/crawler
{
  while IFS= read -r name; do
    case "$name" in
      HOME|HOSTNAME|PWD|OLDPWD|SHLVL|TERM|_|DEBIAN_FRONTEND|CRAWL4AI_VERSION|name) continue ;;
    esac
    printf 'export %s=%q\n' "$name" "${!name}"
  done < <(compgen -e)
  printf 'export PLAYWRIGHT_BROWSERS_PATH=%q\n' "$browsers"
} > /opt/crawler/upstream.env
chmod 0444 /opt/crawler/upstream.env

# uid 999 owns the existing database volume, so it becomes `postgres` (renaming
# in place avoids copying the 1.3 GB browser cache into a new layer). The
# crawler keeps the name `appuser` that upstream's supervisord expects, under a
# new uid that cannot open the database files or socket.
usermod --login postgres --home /var/lib/postgresql --shell /bin/bash appuser
groupmod --new-name postgres appuser
useradd --uid 10001 --user-group --create-home --home-dir /home/crawler --shell /usr/sbin/nologin appuser
for dir in /var/lib/redis /var/log/redis /var/lib/crawl4ai; do
  [[ -d "$dir" ]] || fail "missing upstream writable directory $dir"
  chown -R appuser:appuser "$dir"
done

# Anything else upstream gave uid 999 to write would silently become unwritable.
unexpected="$(find / -xdev \( -path "$upstream_home" -o -path /proc \) -prune -o -user postgres -print 2>/dev/null | head -5)"
[[ -z "$unexpected" ]] || fail "upstream owns more writable paths than known: $unexpected"
echo "crawler-contract: ok"
