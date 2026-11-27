-- Runs on every start; every statement is idempotent.
-- User datasets (docs/dataset-design.md). A dataset = source + field mapping + chunking + embedding + active build.
-- A build loads the dataset once into its own table ds_u<dataset>_b<build>, created by the server (src/server/datasets/store)
-- with fixed column names; table names are made from server ids only. Kept: the active build and the previous one.
CREATE TABLE IF NOT EXISTS datasets (
  id                serial PRIMARY KEY,
  name              text NOT NULL UNIQUE,
  description       text NOT NULL DEFAULT '',
  source            jsonb NOT NULL,          -- DatasetSource (domain package)
  mapping           jsonb,                   -- DatasetMapping; NULL for non-tabular sources
  chunking          jsonb NOT NULL,          -- DatasetChunking
  embedding         jsonb NOT NULL,          -- DatasetEmbedding (model, measured dimensions, MRL, prefixes)
  limits            jsonb NOT NULL DEFAULT '{}',
  license           text,
  active_build_id   integer,
  previous_build_id integer,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- One load of a dataset. status: queued -> fetching -> parsing -> chunking -> embedding -> indexing -> ready | failed | cancelled.
-- Counts are what finished (documents read, chunks made, vectors stored), not what was accepted.
-- snapshot fixes the settings the build ran with (never a token or API key); revision fixes the source data (HF sha, file hashes).
-- cursor is the resume point ({docId, chunkIndex}): a restarted server continues an interrupted build from there.
CREATE TABLE IF NOT EXISTS dataset_builds (
  id                 serial PRIMARY KEY,
  dataset_id         integer NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  status             text NOT NULL DEFAULT 'queued',
  documents_read     integer NOT NULL DEFAULT 0,
  chunks_made        integer NOT NULL DEFAULT 0,
  vectors_stored     integer NOT NULL DEFAULT 0,
  vectors_copied     integer NOT NULL DEFAULT 0,
  documents_skipped  integer NOT NULL DEFAULT 0,
  expected_documents integer,
  error              text,
  snapshot           jsonb NOT NULL,
  revision           jsonb,
  cursor             jsonb,
  table_name         text,
  cancel_requested   boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now(),
  started_at         timestamptz,
  finished_at        timestamptz
);
-- error_code: failure code for the UI (DatasetBuildErrorCode); error stays the operator's free text.
-- usage: model calls of the build (RunUsage, stage dataset-build), merged across resumed runs.
-- attempts / attempt_cursor: crash-loop guard. A run start at the same cursor as the previous start counts one more attempt
-- (a graceful shutdown gives it back); past the limit the build fails with error_code 'crash-loop' instead of restarting forever.
ALTER TABLE dataset_builds ADD COLUMN IF NOT EXISTS error_code text;
ALTER TABLE dataset_builds ADD COLUMN IF NOT EXISTS usage jsonb;
ALTER TABLE dataset_builds ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE dataset_builds ADD COLUMN IF NOT EXISTS attempt_cursor text;
CREATE INDEX IF NOT EXISTS dataset_builds_dataset ON dataset_builds (dataset_id, id DESC);
-- At most one build runs at a time; the queue is the oldest non-final build.
CREATE INDEX IF NOT EXISTS dataset_builds_open ON dataset_builds (id) WHERE status NOT IN ('ready', 'failed', 'cancelled');

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'datasets_active_build_fk') THEN
    ALTER TABLE datasets ADD CONSTRAINT datasets_active_build_fk FOREIGN KEY (active_build_id) REFERENCES dataset_builds(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'datasets_previous_build_fk') THEN
    ALTER TABLE datasets ADD CONSTRAINT datasets_previous_build_fk FOREIGN KEY (previous_build_id) REFERENCES dataset_builds(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Hugging Face settings: a single row. The token is write-only through the admin API (never returned, logged or snapshotted).
CREATE TABLE IF NOT EXISTS hf_settings (
  id         integer PRIMARY KEY CHECK (id = 1),
  token      text NOT NULL DEFAULT '',
  updated_at timestamptz
);
INSERT INTO hf_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
