CREATE TABLE agent_enrollments (
  id uuid PRIMARY KEY,
  digest text NOT NULL UNIQUE,
  organization_id uuid NOT NULL,
  sponsor_id uuid NOT NULL,
  client text NOT NULL,
  environment text NOT NULL CHECK (environment IN ('local','development','staging','production')),
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (organization_id,sponsor_id) REFERENCES memberships ON DELETE CASCADE
);
CREATE INDEX agent_enrollments_sponsor ON agent_enrollments(organization_id,sponsor_id,expires_at);
