-- Runs on every start; every statement is idempotent.
-- Token ledger of a run (RunUsage in the domain package): per node / stage / model request totals, material and context sizes.
-- Old rows stay null.
ALTER TABLE augment_runs ADD COLUMN IF NOT EXISTS usage jsonb;
