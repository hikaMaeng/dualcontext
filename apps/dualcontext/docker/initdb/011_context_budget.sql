-- Runs on every start; every statement is idempotent.
-- Context window of the chat model (tokens one request can use). 0 = unknown: no budget, no pre-send check.
ALTER TABLE ai_server ADD COLUMN IF NOT EXISTS chat_context_tokens integer NOT NULL DEFAULT 150000;
-- Budget record of a run (RunBudgetRecord in the domain package): limits, per-node caps, what was fitted. Old rows stay null.
ALTER TABLE augment_runs ADD COLUMN IF NOT EXISTS budget jsonb;
