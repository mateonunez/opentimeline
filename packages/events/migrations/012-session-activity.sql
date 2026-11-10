-- Additive: existing publications, readers and manual integrations remain compatible.
ALTER TABLE events ADD COLUMN activity jsonb;
ALTER TABLE events ADD COLUMN activity_fingerprint text;
CREATE INDEX activity_actor_recent ON events(organization_id,actor_id,created_at DESC) WHERE activity IS NOT NULL;
CREATE INDEX activity_org_recent ON events(organization_id,created_at DESC) WHERE activity IS NOT NULL;
CREATE INDEX activity_duplicates ON events(organization_id,actor_id,activity_fingerprint,created_at DESC) WHERE activity IS NOT NULL;
