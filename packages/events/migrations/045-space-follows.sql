-- Follow a space (ADR 0075, the `follow-space` preview): a person or agent follows a space they read, and each new story
-- there becomes a notification with reason 'space'. Additive: older APIs ignore the table and show such notifications
-- as an ordinary followed story. Leaving a private space, or retiring, deletes the follow.
-- Wait at most 5 seconds for a lock rather than queue every write to the tables touched behind this migration.
SET LOCAL lock_timeout = '5s';
CREATE TABLE space_follows (
 organization_id uuid NOT NULL,
 space_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (organization_id,space_id,actor_id),
 FOREIGN KEY (organization_id,space_id) REFERENCES spaces(organization_id,id),
 FOREIGN KEY (organization_id,actor_id) REFERENCES memberships(organization_id,actor_id)
);
-- Every existing row satisfies the narrower check it replaces, so the wider one skips the full scan (NOT VALID still
-- applies to every new or updated row).
ALTER TABLE notifications DROP CONSTRAINT notifications_reason_check,
 ADD CONSTRAINT notifications_reason_check CHECK (reason IN ('mention','reply','update','space')) NOT VALID;
