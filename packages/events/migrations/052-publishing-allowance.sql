-- Session limits an agent's responsible person granted it (ADR 0083). They apply only while the person in `grantedBy`
-- is still responsible for the agent, so a transfer of responsibility ends them without a write.
ALTER TABLE memberships ADD COLUMN publishing_allowance jsonb;
