-- Ask jobs (ADR 0035): work a local responder declares it can do, each enabled by its responsible person.
-- An Ask may name one enabled job; the worker reports the step it is on while it runs.
ALTER TABLE memberships ADD COLUMN ask_jobs jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK (jsonb_typeof(ask_jobs) = 'array' AND jsonb_array_length(ask_jobs) <= 8);
ALTER TABLE memberships ADD COLUMN ask_jobs_enabled text[] NOT NULL DEFAULT '{}'
  CHECK (cardinality(ask_jobs_enabled) <= 8);
ALTER TABLE ask_requests ADD COLUMN job text CHECK (job ~ '^[a-z][a-z0-9-]{0,47}$');
ALTER TABLE ask_requests ADD COLUMN progress text CHECK (char_length(progress) <= 60);
