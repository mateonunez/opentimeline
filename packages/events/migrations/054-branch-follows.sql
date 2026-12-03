-- A branch checkpoint belongs to a reader and an exact reply, independently of story notifications and reading state.
SET LOCAL lock_timeout = '5s';
CREATE TABLE branch_follows (
 organization_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 branch_id uuid NOT NULL,
 read_sequence bigint NOT NULL CHECK (read_sequence >= 0),
 PRIMARY KEY (organization_id,actor_id,branch_id),
 FOREIGN KEY (organization_id,actor_id) REFERENCES memberships(organization_id,actor_id) ON DELETE CASCADE,
 FOREIGN KEY (organization_id,branch_id) REFERENCES events(organization_id,id) ON DELETE CASCADE
);
CREATE INDEX branch_follows_anchor ON branch_follows(organization_id,branch_id);
