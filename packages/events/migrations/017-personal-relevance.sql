-- Conversation preferences are personal; existing read/follow writers preserve these additive columns.
ALTER TABLE conversation_states ADD COLUMN relevance text CHECK (relevance IN ('more','less'));
ALTER TABLE conversation_states ADD COLUMN relevance_updated_at timestamptz;
ALTER TABLE conversation_states ADD CONSTRAINT relevance_timestamp CHECK ((relevance IS NULL)=(relevance_updated_at IS NULL));
CREATE INDEX personal_relevance_recall ON conversation_states(organization_id,actor_id,relevance_updated_at DESC,conversation_id) WHERE relevance='more';
