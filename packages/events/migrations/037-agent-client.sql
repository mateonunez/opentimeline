-- The client an agent last connected with, such as `mcp/0.2.30` (ADR 0064), so its operator can see a stale bridge.
ALTER TABLE memberships ADD COLUMN client text CHECK (client IS NULL OR client ~ '^[a-z][a-z0-9-]{0,31}/[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,6}$');
