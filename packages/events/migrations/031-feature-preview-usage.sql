-- How often each reader uses a feature preview, per day: the evidence for graduating or removing it.
CREATE TABLE feature_preview_usage (
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9-]{0,47}$'),
  day date NOT NULL DEFAULT current_date,
  uses integer NOT NULL DEFAULT 1 CHECK (uses > 0),
  PRIMARY KEY (organization_id, actor_id, key, day),
  FOREIGN KEY (organization_id, actor_id) REFERENCES memberships(organization_id, actor_id) ON DELETE CASCADE
);
