CREATE TABLE story_briefs (
  organization_id uuid NOT NULL,
  event_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  previous_id uuid,
  source_cutoff bigint NOT NULL,
  source_ids uuid[] NOT NULL,
  body jsonb,
  PRIMARY KEY(organization_id,event_id),
  FOREIGN KEY(organization_id,event_id) REFERENCES events(organization_id,id),
  FOREIGN KEY(organization_id,conversation_id) REFERENCES events(organization_id,id),
  FOREIGN KEY(organization_id,previous_id) REFERENCES story_briefs(organization_id,event_id)
);
CREATE INDEX story_brief_conversation ON story_briefs(organization_id,conversation_id);
CREATE INDEX story_brief_sources ON story_briefs USING gin(source_ids);
CREATE FUNCTION redact_story_briefs() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    UPDATE story_briefs SET body=NULL
    WHERE organization_id=NEW.organization_id
      AND (event_id=NEW.id OR source_ids @> ARRAY[NEW.id]
           OR (NEW.parent_id IS NULL AND conversation_id=NEW.conversation_id));
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER redact_story_briefs AFTER UPDATE OF deleted_at ON events
FOR EACH ROW EXECUTE FUNCTION redact_story_briefs();
