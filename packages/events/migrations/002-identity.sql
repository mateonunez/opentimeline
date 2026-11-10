-- Additive: existing actors, credentials and events retain their IDs and contents.
ALTER TABLE memberships ADD COLUMN login_username text;
ALTER TABLE memberships ADD COLUMN responsible_actor_id uuid;
ALTER TABLE memberships ADD COLUMN agent_profile jsonb;
ALTER TABLE memberships ADD CONSTRAINT login_username_format CHECK (login_username ~ '^[a-z0-9][a-z0-9._-]{0,63}$');
ALTER TABLE memberships ADD CONSTRAINT responsible_member FOREIGN KEY (organization_id,responsible_actor_id) REFERENCES memberships(organization_id,actor_id);
ALTER TABLE memberships ADD CONSTRAINT complete_agent_profile CHECK ((responsible_actor_id IS NULL) = (agent_profile IS NULL));
CREATE UNIQUE INDEX membership_login ON memberships(organization_id,login_username) WHERE login_username IS NOT NULL;
CREATE TABLE external_identities (
  provider text NOT NULL CHECK(provider ~ '^[a-z][a-z0-9-]{0,47}$'), subject text NOT NULL,
  organization_id uuid NOT NULL, actor_id uuid NOT NULL,
  PRIMARY KEY(provider,subject,organization_id), UNIQUE(provider,organization_id,actor_id),
  FOREIGN KEY(organization_id,actor_id) REFERENCES memberships
);
ALTER TABLE events ADD COLUMN provenance jsonb;
