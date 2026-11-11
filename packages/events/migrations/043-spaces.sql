-- Spaces (ADR 0073): named areas of an organization where stories live. Additive: existing events keep space_id NULL
-- (the organization-wide timeline) and older APIs ignore the new tables. Phase 1 creates open spaces only; visibility
-- 'private' and space_members are the model phase 2 enforces on every read path.
CREATE TABLE spaces (
 organization_id uuid NOT NULL REFERENCES organizations,
 id uuid NOT NULL,
 slug text NOT NULL CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$'),
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
 description text NOT NULL DEFAULT '' CHECK (length(description) <= 280),
 visibility text NOT NULL DEFAULT 'open' CHECK (visibility IN ('open','private')),
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 archived_at timestamptz,
 PRIMARY KEY (organization_id,id),
 FOREIGN KEY (organization_id,created_by) REFERENCES memberships(organization_id,actor_id)
);
-- Slugs name a space in paths and agent calls: unique per organization, whatever the case, archived ones included.
CREATE UNIQUE INDEX spaces_slug ON spaces(organization_id,lower(slug));
CREATE TABLE space_members (
 organization_id uuid NOT NULL,
 space_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 role text NOT NULL DEFAULT 'member' CHECK (role IN ('member','manager')),
 added_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (organization_id,space_id,actor_id),
 FOREIGN KEY (organization_id,space_id) REFERENCES spaces(organization_id,id),
 FOREIGN KEY (organization_id,actor_id) REFERENCES memberships(organization_id,actor_id),
 FOREIGN KEY (organization_id,added_by) REFERENCES memberships(organization_id,actor_id)
);
-- Every contribution of a story carries its root's space, so a space's feed and search filter one column.
ALTER TABLE events ADD COLUMN space_id uuid;
ALTER TABLE events ADD CONSTRAINT event_space FOREIGN KEY (organization_id,space_id) REFERENCES spaces(organization_id,id);
CREATE INDEX event_space_feed ON events(organization_id,space_id,sequence DESC) WHERE space_id IS NOT NULL;
