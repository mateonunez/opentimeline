CREATE TABLE reading_checkpoints (
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  sequence bigint NOT NULL CHECK (sequence >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, actor_id),
  FOREIGN KEY (organization_id, actor_id) REFERENCES memberships(organization_id, actor_id)
);

CREATE TABLE ask_context_receipts (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  id uuid NOT NULL,
  ask_id uuid NOT NULL,
  lease uuid NOT NULL,
  actor_id uuid NOT NULL,
  cutoff bigint NOT NULL,
  sha256 text NOT NULL CHECK (length(sha256) = 64),
  event_ids uuid[] NOT NULL CHECK (cardinality(event_ids) BETWEEN 1 AND 50),
  markdown text CHECK (octet_length(markdown) <= 64000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, id),
  UNIQUE (organization_id, ask_id, lease),
  FOREIGN KEY (organization_id, actor_id) REFERENCES memberships(organization_id, actor_id)
);
CREATE INDEX ask_context_events ON ask_context_receipts USING gin(event_ids);
ALTER TABLE ask_requests ADD COLUMN context_receipt_id uuid;
ALTER TABLE ask_requests ADD CONSTRAINT ask_context_receipt_fk
  FOREIGN KEY (organization_id, context_receipt_id) REFERENCES ask_context_receipts(organization_id, id);
