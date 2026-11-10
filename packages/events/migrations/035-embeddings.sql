-- Semantic search (ADR 0055): one normalized vector per live contribution, from the configured local model. Plain
-- real[] in stock PostgreSQL: at this size an exact dot product over every vector is fast enough, and no extension or
-- image change is needed. pgvector is the upgrade when the corpus outgrows it.
CREATE TABLE event_embeddings (
  organization_id uuid NOT NULL,
  event_id uuid NOT NULL,
  model text NOT NULL,
  embedding real[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, event_id),
  FOREIGN KEY (organization_id, event_id) REFERENCES events(organization_id, id) ON DELETE CASCADE
);

-- Normalized vectors: the dot product is the cosine similarity.
CREATE FUNCTION embedding_similarity(a real[], b real[]) RETURNS double precision LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT sum(x::double precision * y) FROM unnest(a, b) AS t(x, y) $$;

-- A vector is derived from content: deleting the contribution deletes it.
CREATE FUNCTION forget_embedding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM event_embeddings WHERE organization_id = NEW.organization_id AND event_id = NEW.id;
  RETURN NEW;
END $$;
CREATE TRIGGER forget_embedding AFTER UPDATE OF deleted_at ON events
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION forget_embedding();
