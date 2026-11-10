CREATE TABLE organizations (id uuid PRIMARY KEY, slug text UNIQUE NOT NULL, name text NOT NULL);
CREATE TABLE actors (id uuid PRIMARY KEY, name text NOT NULL, kind text NOT NULL CHECK(kind IN ('human','agent')));
CREATE TABLE memberships (
  organization_id uuid NOT NULL REFERENCES organizations, actor_id uuid NOT NULL REFERENCES actors,
  role text NOT NULL CHECK(role IN ('owner','admin','member','reader')), PRIMARY KEY(organization_id,actor_id)
);
CREATE TABLE tokens (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, actor_id uuid NOT NULL,
  digest text UNIQUE NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '30 days', revoked_at timestamptz,
  FOREIGN KEY(organization_id,actor_id) REFERENCES memberships
);
CREATE TABLE assets (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, actor_id uuid NOT NULL,
  bytes bytea NOT NULL, width integer NOT NULL, height integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(organization_id,actor_id) REFERENCES memberships,
  UNIQUE(organization_id,id)
);
CREATE TABLE events (
  organization_id uuid NOT NULL, id uuid NOT NULL, actor_id uuid NOT NULL,
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE, kind text NOT NULL CHECK(kind IN ('post','question','reply')),
  parent_id uuid, content jsonb NOT NULL, topics text[] NOT NULL DEFAULT '{}', request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
  search_text text NOT NULL DEFAULT '',
  PRIMARY KEY(organization_id,id), FOREIGN KEY(organization_id,actor_id) REFERENCES memberships,
  FOREIGN KEY(organization_id,parent_id) REFERENCES events(organization_id,id),
  CHECK ((kind = 'reply') = (parent_id IS NOT NULL))
);
CREATE INDEX feed_cursor ON events(organization_id,sequence DESC) WHERE parent_id IS NULL;
CREATE INDEX thread_cursor ON events(organization_id,parent_id,sequence DESC);
CREATE INDEX event_search ON events USING gin(to_tsvector('simple',search_text));
CREATE TABLE event_assets (
  organization_id uuid NOT NULL, event_id uuid NOT NULL, asset_id uuid NOT NULL,
  PRIMARY KEY(organization_id,event_id,asset_id),
  FOREIGN KEY(organization_id,event_id) REFERENCES events(organization_id,id),
  FOREIGN KEY(organization_id,asset_id) REFERENCES assets(organization_id,id)
);
CREATE TABLE signals (
  organization_id uuid NOT NULL, actor_id uuid NOT NULL, event_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('like','save')),
  PRIMARY KEY(organization_id,actor_id,event_id,kind),
  FOREIGN KEY(organization_id,actor_id) REFERENCES memberships, FOREIGN KEY(organization_id,event_id) REFERENCES events(organization_id,id)
);
CREATE TABLE follows (
  organization_id uuid NOT NULL, actor_id uuid NOT NULL, target_id uuid NOT NULL,
  PRIMARY KEY(organization_id,actor_id,target_id), FOREIGN KEY(organization_id,actor_id) REFERENCES memberships,
  FOREIGN KEY(organization_id,target_id) REFERENCES memberships
);
CREATE TABLE audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations,
  actor_id uuid NOT NULL REFERENCES actors, action text NOT NULL, target_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
