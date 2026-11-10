ALTER TABLE organizations ADD COLUMN settings jsonb NOT NULL DEFAULT '{"description":"","agentPublishingEnabled":true,"tokenDays":30}';
ALTER TABLE memberships ADD COLUMN active boolean NOT NULL DEFAULT true;
ALTER TABLE memberships ADD COLUMN preferences jsonb NOT NULL DEFAULT '{"notifications":"participating","mutedActors":[],"mutedTopics":[]}';
ALTER TABLE tokens ADD COLUMN label text NOT NULL DEFAULT '';
ALTER TABLE events ADD COLUMN presentation jsonb;
ALTER TABLE events ADD COLUMN mentions uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE events ADD COLUMN correction_reason text;
ALTER TABLE events ADD COLUMN conversation_id uuid;
WITH RECURSIVE threads AS (
 SELECT organization_id,id,id AS root FROM events WHERE parent_id IS NULL AND supersedes_id IS NULL
 UNION ALL
 SELECT e.organization_id,e.id,t.root FROM events e JOIN threads t ON e.organization_id=t.organization_id AND COALESCE(e.parent_id,e.supersedes_id)=t.id
) UPDATE events e SET conversation_id=t.root FROM threads t WHERE e.organization_id=t.organization_id AND e.id=t.id;
ALTER TABLE events ALTER COLUMN conversation_id SET NOT NULL;
ALTER TABLE events ADD CONSTRAINT conversation_root FOREIGN KEY(organization_id,conversation_id) REFERENCES events(organization_id,id);
ALTER TABLE events DROP CONSTRAINT source_update_only;
ALTER TABLE events ADD CONSTRAINT root_update_only CHECK(supersedes_id IS NULL OR parent_id IS NULL);
CREATE INDEX conversation_cursor ON events(organization_id,conversation_id,sequence DESC);
CREATE TABLE conversation_states (
 organization_id uuid NOT NULL,actor_id uuid NOT NULL,conversation_id uuid NOT NULL,
 subscribed boolean NOT NULL DEFAULT false, read_sequence bigint NOT NULL DEFAULT 0,
 PRIMARY KEY(organization_id,actor_id,conversation_id),
 FOREIGN KEY(organization_id,actor_id) REFERENCES memberships,
 FOREIGN KEY(organization_id,conversation_id) REFERENCES events(organization_id,id)
);
CREATE TABLE acknowledgements (
 organization_id uuid NOT NULL,actor_id uuid NOT NULL,event_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,actor_id,event_id),
 FOREIGN KEY(organization_id,actor_id) REFERENCES memberships,
 FOREIGN KEY(organization_id,event_id) REFERENCES events(organization_id,id)
);
CREATE TABLE notifications (
 sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization_id uuid NOT NULL,actor_id uuid NOT NULL,event_id uuid NOT NULL,conversation_id uuid NOT NULL,
 reason text NOT NULL CHECK(reason IN ('mention','reply','update')),created_at timestamptz NOT NULL DEFAULT now(),read_at timestamptz,
 UNIQUE(organization_id,actor_id,event_id),
 FOREIGN KEY(organization_id,actor_id) REFERENCES memberships,
 FOREIGN KEY(organization_id,event_id) REFERENCES events(organization_id,id),
 FOREIGN KEY(organization_id,conversation_id) REFERENCES events(organization_id,id)
);
CREATE INDEX notification_inbox ON notifications(organization_id,actor_id,sequence DESC);
CREATE INDEX notification_unread ON notifications(organization_id,actor_id,sequence DESC) WHERE read_at IS NULL;
CREATE INDEX subscribed_conversations ON conversation_states(organization_id,conversation_id) WHERE subscribed;
ALTER INDEX one_source_successor RENAME TO one_revision_successor;
