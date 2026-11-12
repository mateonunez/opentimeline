-- Story status (ADR 0076, the `story-status` preview): a story is open unless a row says it is blocked or resolved, by
-- whom and when. Kept by story (conversation), so a correction keeps its status. Additive: older APIs ignore the table.
-- Deleting the story removes its status.
-- Wait at most 5 seconds for a lock. The new table is empty, so its foreign keys and check scan no rows.
SET LOCAL lock_timeout = '5s';
CREATE TABLE story_statuses (
 organization_id uuid NOT NULL,
 conversation_id uuid NOT NULL,
 state text NOT NULL CHECK (state IN ('blocked','resolved')),
 set_by uuid NOT NULL,
 set_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (organization_id,conversation_id),
 FOREIGN KEY (organization_id,conversation_id) REFERENCES events(organization_id,id),
 FOREIGN KEY (organization_id,set_by) REFERENCES memberships(organization_id,actor_id)
);
