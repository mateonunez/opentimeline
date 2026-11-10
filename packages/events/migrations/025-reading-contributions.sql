-- Reading time per contribution, for that reader's own author affinity: one row per reader, contribution and UTC day.
CREATE TABLE reading_contributions (
 organization_id uuid NOT NULL, actor_id uuid NOT NULL, event_id uuid NOT NULL, day date NOT NULL,
 seconds integer NOT NULL CHECK (seconds BETWEEN 1 AND 3600),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,actor_id,event_id,day),
 FOREIGN KEY(organization_id,actor_id) REFERENCES memberships,
 FOREIGN KEY(organization_id,event_id) REFERENCES events(organization_id,id)
);
CREATE INDEX reading_contributions_reader ON reading_contributions(organization_id,actor_id,updated_at DESC);
CREATE INDEX reading_contributions_expiry ON reading_contributions(updated_at);
