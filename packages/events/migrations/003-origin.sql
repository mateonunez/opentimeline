-- Nullable additions preserve existing publications and their idempotency hashes.
ALTER TABLE events ADD COLUMN origin jsonb;
ALTER TABLE events ADD COLUMN supersedes_id uuid;
ALTER TABLE events ADD CONSTRAINT superseded_event FOREIGN KEY(organization_id,supersedes_id) REFERENCES events(organization_id,id);
ALTER TABLE events ADD CONSTRAINT source_update_only CHECK(supersedes_id IS NULL OR (origin IS NOT NULL AND parent_id IS NULL));
CREATE UNIQUE INDEX source_revision ON events(organization_id,actor_id,(origin->>'system'),(origin->>'externalId'),(origin->>'revision')) WHERE origin IS NOT NULL;
CREATE UNIQUE INDEX one_source_successor ON events(organization_id,supersedes_id) WHERE supersedes_id IS NOT NULL;
CREATE INDEX source_history ON events(organization_id,actor_id,(origin->>'system'),(origin->>'externalId'),sequence DESC) WHERE origin IS NOT NULL;
