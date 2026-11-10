-- When each seat last presented a valid credential (ADR 0049). Authentication refreshes it at most once a minute;
-- agents without a fresh one lose their credentials after the configured idle period.
ALTER TABLE memberships ADD COLUMN last_seen_at timestamptz;
-- Until now only responders recorded contact: start every seat from its latest evidence of use.
UPDATE memberships m SET last_seen_at = GREATEST(
  m.ask_last_seen_at,
  (SELECT max(t.created_at) FROM tokens t WHERE t.organization_id = m.organization_id AND t.actor_id = m.actor_id),
  (SELECT max(e.created_at) FROM events e WHERE e.organization_id = m.organization_id AND e.actor_id = m.actor_id)
);
