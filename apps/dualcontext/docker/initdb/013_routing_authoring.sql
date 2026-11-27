-- Runs on every start; every statement is idempotent.
-- Routing-aware researcher authoring (docs/routing-authoring-design.md).

-- R4 routing profile of a researcher (ResearcherRoutingProfile: embeddingText, scope, exclude, examples). Read only by
-- router steps that opt in (embedding text/examples, llm scope); NULL = today's behaviour.
ALTER TABLE researchers ADD COLUMN IF NOT EXISTS routing jsonb;

-- Check queries. researcher_id NULL = a common set (e.g. unrelated queries). expect: select | avoid for that researcher.
-- purpose: tune (seen by improvement suggestions) | verify (held out). Log labels copy the query text, because the run log
-- keeps only the latest 500 runs.
CREATE TABLE IF NOT EXISTS routing_queries (
  id              serial PRIMARY KEY,
  researcher_id   integer REFERENCES researchers(id) ON DELETE CASCADE,
  text            text NOT NULL,
  kind            text NOT NULL,
  purpose         text NOT NULL DEFAULT 'tune',
  expect          text NOT NULL,
  expected_others integer[] NOT NULL DEFAULT '{}',
  source          jsonb NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS routing_queries_researcher ON routing_queries (researcher_id, id);

-- Check runs. snapshot = draft, router stage and prompt, embedding/chat models, thresholds, query set, compared researchers,
-- fingerprint (stale detection). Bounded: the server keeps the latest N per researcher (retainedChecksPerResearcher).
CREATE TABLE IF NOT EXISTS routing_checks (
  id             serial PRIMARY KEY,
  researcher_id  integer REFERENCES researchers(id) ON DELETE CASCADE,
  status         text NOT NULL DEFAULT 'queued',
  progress_done  integer NOT NULL DEFAULT 0,
  progress_total integer NOT NULL DEFAULT 0,
  snapshot       jsonb NOT NULL,
  result         jsonb,
  error          text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz
);
CREATE INDEX IF NOT EXISTS routing_checks_researcher ON routing_checks (researcher_id, id DESC);

-- Analysis records: material shown to the author, never applied automatically. target_kind: researcher | group | router.
-- status: open | applied | disproved. Agent sessions and scripts post them through the admin API.
CREATE TABLE IF NOT EXISTS routing_findings (
  id          serial PRIMARY KEY,
  target_kind text NOT NULL,
  target_id   integer NOT NULL,
  observation text NOT NULL,
  evidence    jsonb NOT NULL DEFAULT '{"runIds":[],"queries":[],"reports":[]}',
  settings    jsonb,
  author      text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'open',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS routing_findings_target ON routing_findings (target_kind, target_id, status);
