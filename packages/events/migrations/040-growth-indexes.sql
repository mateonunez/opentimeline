-- Track records (ADR 0040) ask, for every agent root, whether a person opened it: that lookup is by conversation, which
-- the reader-first primary key cannot serve.
CREATE INDEX IF NOT EXISTS reading_engagement_conversation ON reading_engagement(organization_id,conversation_id);
-- A profile's "Works on" reads an author's contributions newest first, replies included; event_actor_roots covers roots only.
CREATE INDEX IF NOT EXISTS event_actor_recent ON events(organization_id,actor_id,sequence DESC);
