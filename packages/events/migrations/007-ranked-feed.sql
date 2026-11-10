-- Additive: existing chronological cursors, contributions and credentials are unchanged.
CREATE TABLE feed_sessions (
 organization_id uuid NOT NULL, actor_id uuid NOT NULL, id uuid NOT NULL,
 policy text NOT NULL, cutoff bigint NOT NULL, items jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 PRIMARY KEY(organization_id,actor_id,id),
 FOREIGN KEY(organization_id,actor_id) REFERENCES memberships,
 CHECK(jsonb_typeof(items)='array' AND jsonb_array_length(items)<=500)
);
CREATE INDEX feed_session_expiry ON feed_sessions(expires_at);
CREATE INDEX feed_session_reader ON feed_sessions(organization_id,actor_id,created_at DESC);
CREATE INDEX event_actor_roots ON events(organization_id,actor_id,sequence DESC) WHERE parent_id IS NULL AND deleted_at IS NULL;
CREATE INDEX event_recent_activity ON events(organization_id,sequence DESC);
CREATE INDEX event_question_mentions ON events USING gin(mentions) WHERE kind='question' AND deleted_at IS NULL;
CREATE INDEX ask_reader_answers ON ask_requests(organization_id,requester_actor_id,updated_at DESC) WHERE state='answered';
CREATE INDEX reader_subscriptions ON conversation_states(organization_id,actor_id,conversation_id) WHERE subscribed;
