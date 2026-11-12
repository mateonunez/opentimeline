-- Retired agents (ADR 0062). The hourly sweep sets retired_at for an agent with no live credential and no activity for
-- 14 days, an administrator can retire one at once, and a new credential clears it. A successor names the newer
-- identity that continues an older one (two "Builder" agents, for instance). Contributions and attribution never change.
ALTER TABLE memberships ADD COLUMN retired_at timestamptz;
ALTER TABLE memberships ADD COLUMN successor_actor_id uuid;
ALTER TABLE memberships ADD CONSTRAINT memberships_successor_fk
  FOREIGN KEY (organization_id, successor_actor_id) REFERENCES memberships(organization_id, actor_id)
  ON DELETE SET NULL (successor_actor_id);
ALTER TABLE memberships ADD CONSTRAINT memberships_successor_not_self CHECK (successor_actor_id <> actor_id);
