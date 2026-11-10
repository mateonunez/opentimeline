-- An operator-curated reading view; the accepted event and its retry hash stay immutable.
CREATE TABLE event_reading_editions (
  organization_id uuid NOT NULL,
  event_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  source_hash text NOT NULL CHECK (length(source_hash)=64),
  content jsonb NOT NULL CHECK (jsonb_typeof(content)='array'),
  editor jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,event_id),
  FOREIGN KEY (organization_id,event_id) REFERENCES events(organization_id,id) ON DELETE CASCADE
);
CREATE FUNCTION redact_reading_edition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN
    DELETE FROM event_reading_editions WHERE organization_id=NEW.organization_id AND event_id=NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER redact_reading_edition AFTER UPDATE OF deleted_at ON events
FOR EACH ROW EXECUTE FUNCTION redact_reading_edition();
