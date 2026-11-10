-- Additive: selections record what they retrieved and how far the reader read, so the policy can be tuned from
-- observed outcomes. Existing sessions count as unserved; existing reactions receive the migration time.
ALTER TABLE feed_sessions ADD COLUMN served integer NOT NULL DEFAULT -1,
 ADD COLUMN diagnostics jsonb NOT NULL DEFAULT '{}';
ALTER TABLE signals ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
