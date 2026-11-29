# One container, three process groups: PostgreSQL (pgvector + Korean full-text
# search), the Node server, and the Crawl4AI headless-browser crawler.
# The project is built on the host; this copies the result. Never add a project
# build step here - see the docker-compose-module-design skill. The only
# compilation is image-owned OS tooling (mecab-ko, textsearch_ko).
#
# Layout: the final stage is the *official Crawl4AI image* and this service is
# added on top of it, so a crawler update is one value below. Everything that
# depends on Crawl4AI's insides lives in docker/crawler/ (see docs/crawler.md).

# THE crawler version. Check a candidate before changing it:
#   npm run crawler:check -- <version>
ARG CRAWL4AI_VERSION=0.9.5

# --------------------------------------------- Korean analyzer (build only) ---
# Pinned to the Debian release of the crawler image: the compiled libraries and
# the existing database cluster both depend on its glibc.
FROM pgvector/pgvector:pg17-bookworm AS korean
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl make g++ patch git automake autoconf libtool \
      postgresql-server-dev-17 \
    && curl -fLO https://bitbucket.org/eunjeon/mecab-ko/downloads/mecab-0.996-ko-0.9.2.tar.gz \
    && tar zxf mecab-0.996-ko-0.9.2.tar.gz \
    && (cd mecab-0.996-ko-0.9.2 && ./configure && make && make install && make install DESTDIR=/out) \
    && ldconfig \
    && curl -fLO https://bitbucket.org/eunjeon/mecab-ko-dic/downloads/mecab-ko-dic-2.1.1-20180720.tar.gz \
    && tar zxf mecab-ko-dic-2.1.1-20180720.tar.gz \
    && (cd mecab-ko-dic-2.1.1-20180720 && ./autogen.sh && ./configure && make && make install && make install DESTDIR=/out) \
    && mkdir -p /out/usr/local/etc \
    && echo "dicdir = /usr/local/lib/mecab/dic/mecab-ko-dic" > /usr/local/etc/mecabrc \
    && cp /usr/local/etc/mecabrc /out/usr/local/etc/mecabrc \
    && git clone --depth 1 https://github.com/i0seph/textsearch_ko.git \
    && (cd textsearch_ko && make USE_PGXS=1 && make USE_PGXS=1 install DESTDIR=/out)

# ------------------------------------------------------------- Node runtime ---
# dist is a self-contained bundle, so no npm and no node_modules are needed.
# The major matches esbuild --target and @types/node.
FROM node:26-bookworm-slim AS node

# ------------------------------------------------------------------ runtime ---
FROM unclecode/crawl4ai:${CRAWL4AI_VERSION}

ARG INITDB_SHA256
LABEL io.dualcontext.initdb="${INITDB_SHA256}"
USER root

# 1. Verify the upstream image still has the shape this service relies on, then
#    separate the two unprivileged accounts. Must run before PostgreSQL is
#    installed: its packages reuse the `postgres` account created here.
COPY apps/dualcontext/docker/crawler/prepare-image.sh /tmp/prepare-image.sh
RUN bash /tmp/prepare-image.sh && rm /tmp/prepare-image.sh

# 2. PostgreSQL 17 + pgvector from the same PGDG repository the database image
#    uses. git is for the codebase researcher's runtime clones; libatomic1 for
#    node; sudo only lets `postgres` start the crawler as `appuser`.
COPY --from=korean /etc/apt/sources.list.d/pgdg.list /etc/apt/sources.list.d/pgdg.list
COPY --from=korean /usr/local/share/keyrings/postgres.gpg.asc /usr/local/share/keyrings/postgres.gpg.asc
RUN apt-get update \
    && apt-get install -y --no-install-recommends postgresql-common \
    && sed -ri 's/^#?(create_main_cluster) .*/\1 = false/' /etc/postgresql-common/createcluster.conf \
    && apt-get install -y --no-install-recommends \
      postgresql-17 postgresql-17-pgvector libatomic1 ca-certificates git sudo \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o postgres -g postgres -m 0750 /var/lib/postgresql/data

COPY --from=korean /out/ /
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN ldconfig

# 3. This service. Root-owned and read-only for both runtime accounts; the sudo
#    rule below is only safe because `postgres` cannot rewrite start.sh.
WORKDIR /opt/dualcontext
COPY apps/dualcontext/dist ./dist
COPY apps/dualcontext/docker/initdb ./initdb
COPY --chmod=755 apps/dualcontext/docker/entrypoint.sh apps/dualcontext/docker/healthcheck.sh ./
COPY --chmod=755 apps/dualcontext/docker/crawler/start.sh apps/dualcontext/docker/crawler/supervise.sh ./crawler/
COPY --chmod=440 apps/dualcontext/docker/crawler/sudoers /etc/sudoers.d/dualcontext-crawler
# /app belongs to Crawl4AI. The link keeps the published MCP client command
# (`docker exec -i dualcontext node /app/dist/server/index.js --stdio`) working.
RUN visudo -cf /etc/sudoers.d/dualcontext-crawler && ln -s /opt/dualcontext/dist /app/dist

ENV NODE_ENV=production
ENV PORT=18081
ENV PATH="/usr/lib/postgresql/17/bin:${PATH}"
ENV DUALCONTEXT_DATA_DIR=/var/lib/postgresql/data
# PostgreSQL has no TCP listener: it is reachable only through a unix socket
# that the `postgres` account alone may open. Trust auth is safe only because of
# that - the crawler shares this network namespace. See docs/constraints.md.
ENV PGHOST=/var/run/postgresql
ENV DUALCONTEXT_DATABASE_URL="postgresql://postgres@localhost/dualcontext?host=/var/run/postgresql"
# The crawler listens on this container's loopback only.
ENV DUALCONTEXT_CRAWLER_URL=http://127.0.0.1:11235

# PostgreSQL and Node run as `postgres`; the crawler as `appuser`.
USER postgres

EXPOSE 18081

# Healthy = HTTP health (includes a database round trip) and the crawler answer.
HEALTHCHECK --interval=30s --timeout=8s --start-period=60s --retries=3 \
  CMD /opt/dualcontext/healthcheck.sh

ENTRYPOINT ["/opt/dualcontext/entrypoint.sh"]
CMD []
