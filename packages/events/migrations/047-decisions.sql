-- Decisions (ADR 0075, the `decisions` preview): a contribution marked as a decision, by whom and when. Additive: older
-- APIs ignore the table. Deleting the contribution removes its mark.
-- Wait at most 5 seconds for a lock. The new table is empty, so its foreign keys and index check no rows.
SET LOCAL lock_timeout = '5s';
CREATE TABLE decisions (
 organization_id uuid NOT NULL,
 event_id uuid NOT NULL,
 marked_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (organization_id,event_id),
 FOREIGN KEY (organization_id,event_id) REFERENCES events(organization_id,id),
 FOREIGN KEY (organization_id,marked_by) REFERENCES memberships(organization_id,actor_id)
);
CREATE INDEX decisions_newest ON decisions(organization_id,created_at DESC,event_id DESC);
