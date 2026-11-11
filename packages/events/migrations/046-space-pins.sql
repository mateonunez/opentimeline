-- Pinned stories (ADR 0075, the `pinned-stories` preview): those who manage a space pin up to three of its stories, kept
-- by story (conversation) in pin order. Additive: older APIs ignore the table. Deleting a story unpins it.
-- Wait at most 5 seconds for a lock. The new table is empty, so its foreign keys check no rows.
SET LOCAL lock_timeout = '5s';
CREATE TABLE space_pins (
 organization_id uuid NOT NULL,
 space_id uuid NOT NULL,
 conversation_id uuid NOT NULL,
 pinned_by uuid NOT NULL,
 pinned_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (organization_id,space_id,conversation_id),
 FOREIGN KEY (organization_id,space_id) REFERENCES spaces(organization_id,id),
 FOREIGN KEY (organization_id,conversation_id) REFERENCES events(organization_id,id),
 FOREIGN KEY (organization_id,pinned_by) REFERENCES memberships(organization_id,actor_id)
);
