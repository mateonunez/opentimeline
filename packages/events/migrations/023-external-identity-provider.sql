-- External sign-in names its provider by configuration; any lowercase slug is valid.
-- Databases that applied an earlier 002 with a single fixed provider get the same rule.
ALTER TABLE external_identities DROP CONSTRAINT IF EXISTS external_identities_provider_check;
ALTER TABLE external_identities ADD CONSTRAINT external_identities_provider_check CHECK (provider ~ '^[a-z][a-z0-9-]{0,47}$');
