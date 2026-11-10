-- A small retrieval projection prevents an arbitrary membership-ID cap excluding active authors.
CREATE TABLE feed_author_activity (
 organization_id uuid NOT NULL,actor_id uuid NOT NULL,latest_sequence bigint NOT NULL,
 PRIMARY KEY(organization_id,actor_id),
 FOREIGN KEY(organization_id,actor_id) REFERENCES memberships
);
INSERT INTO feed_author_activity(organization_id,actor_id,latest_sequence)
 SELECT organization_id,actor_id,max(sequence) FROM events WHERE parent_id IS NULL AND deleted_at IS NULL GROUP BY organization_id,actor_id;
CREATE INDEX feed_active_authors ON feed_author_activity(organization_id,latest_sequence DESC,actor_id);
