-- A reader's own reading of a story, for that reader's For you only: one row per reader, story and UTC day.
-- Dwell is visible, active time on the story page; deepest_sequence is the furthest contribution seen.
CREATE TABLE reading_engagement (
 organization_id uuid NOT NULL, actor_id uuid NOT NULL, conversation_id uuid NOT NULL, day date NOT NULL,
 opens integer NOT NULL DEFAULT 0 CHECK (opens BETWEEN 0 AND 1000),
 dwell_seconds integer NOT NULL DEFAULT 0 CHECK (dwell_seconds BETWEEN 0 AND 3600),
 deepest_sequence bigint NOT NULL DEFAULT 0,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,actor_id,conversation_id,day),
 FOREIGN KEY(organization_id,actor_id) REFERENCES memberships,
 FOREIGN KEY(organization_id,conversation_id) REFERENCES events(organization_id,id)
);
CREATE INDEX reading_engagement_reader ON reading_engagement(organization_id,actor_id,updated_at DESC);
CREATE INDEX reading_engagement_expiry ON reading_engagement(updated_at);
