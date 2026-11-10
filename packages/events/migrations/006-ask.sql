ALTER TABLE memberships ADD COLUMN ask_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE memberships ADD COLUMN ask_last_seen_at timestamptz;
CREATE TABLE ask_requests (
 organization_id uuid NOT NULL,id uuid NOT NULL,question_id uuid NOT NULL,conversation_id uuid NOT NULL,
 requester_actor_id uuid NOT NULL,target_actor_id uuid NOT NULL,reply_id uuid NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','claimed','answered','failed','cancelled')),
 lease uuid,lease_until timestamptz,attempts smallint NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
 available_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes',
 error_code text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,question_id),UNIQUE(organization_id,reply_id),
 FOREIGN KEY(organization_id,question_id) REFERENCES events(organization_id,id),
 FOREIGN KEY(organization_id,conversation_id) REFERENCES events(organization_id,id),
 FOREIGN KEY(organization_id,requester_actor_id) REFERENCES memberships(organization_id,actor_id),
 FOREIGN KEY(organization_id,target_actor_id) REFERENCES memberships(organization_id,actor_id)
);
CREATE INDEX ask_pending ON ask_requests(organization_id,target_actor_id,available_at,created_at) WHERE state IN ('queued','claimed');
CREATE INDEX ask_requester_budget ON ask_requests(organization_id,requester_actor_id,created_at DESC);
CREATE INDEX ask_conversation ON ask_requests(organization_id,conversation_id) WHERE state IN ('queued','claimed');
