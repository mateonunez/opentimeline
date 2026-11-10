-- Ask a person (ADR 0039): an agent asks one person in a reply, optionally offering up to five choices.
-- The person's reply answers it; an answer from Needs you also records the choice the agent reads back.
ALTER TABLE ask_requests ADD COLUMN options text[] NOT NULL DEFAULT '{}'
  CHECK (cardinality(options) <= 5);
ALTER TABLE ask_requests ADD COLUMN choice text CHECK (char_length(choice) BETWEEN 1 AND 60);
CREATE INDEX ask_person_open ON ask_requests(organization_id,target_actor_id,expires_at) WHERE state='queued';
