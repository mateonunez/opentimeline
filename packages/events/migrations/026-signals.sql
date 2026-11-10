-- Signals: what a system observed (ADR 0031). The latest signal per system, kind and subject is that subject's
-- current condition; it reaches its responsible person's Needs you while its attention is not 'none'.
ALTER TABLE tokens DROP CONSTRAINT token_scopes_valid;
ALTER TABLE tokens ADD CONSTRAINT token_scopes_valid CHECK (
  scopes IS NULL OR (
    cardinality(scopes) BETWEEN 1 AND 5
    AND scopes <@ ARRAY['read','publish','participate','respond','signal']::text[]
    AND array_position(scopes, NULL) IS NULL
    AND scopes @> ARRAY['read']::text[]
  )
);
CREATE TABLE system_signals (
  organization_id uuid NOT NULL,
  id uuid NOT NULL,
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  system_id uuid NOT NULL,
  responsible_id uuid NOT NULL,
  agent_id uuid,
  kind text NOT NULL,
  subject text NOT NULL,
  state text,
  attention text NOT NULL CHECK (attention IN ('none','attention','urgent')),
  summary text NOT NULL,
  url text,
  attributes jsonb NOT NULL DEFAULT '{}',
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  FOREIGN KEY (organization_id, system_id) REFERENCES memberships ON DELETE CASCADE
);
CREATE INDEX system_signals_condition ON system_signals(organization_id, system_id, kind, subject, occurred_at DESC, sequence DESC);
CREATE INDEX system_signals_responsible ON system_signals(organization_id, responsible_id, received_at DESC);
CREATE INDEX system_signals_subject ON system_signals(organization_id, subject, sequence DESC);
CREATE INDEX system_signals_recent ON system_signals(organization_id, sequence DESC);
CREATE INDEX system_signals_received ON system_signals(received_at);
-- A person's acknowledgement of a condition, up to the signal they saw; a newer signal that needs them reopens it.
CREATE TABLE attention_acks (
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  system_id uuid NOT NULL,
  kind text NOT NULL,
  subject text NOT NULL,
  through_sequence bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, actor_id, system_id, kind, subject),
  FOREIGN KEY (organization_id, actor_id) REFERENCES memberships ON DELETE CASCADE
);
