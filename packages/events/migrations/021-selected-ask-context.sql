ALTER TABLE memberships DROP CONSTRAINT feature_preview_shape;
ALTER TABLE memberships ADD CONSTRAINT feature_preview_shape CHECK (
  jsonb_typeof(feature_previews)='object'
  AND feature_previews - ARRAY['story-briefs','reading-editions','ask-across-stories'] = '{}'::jsonb
  AND (feature_previews->'story-briefs' IS NULL OR jsonb_typeof(feature_previews->'story-briefs')='boolean')
  AND (feature_previews->'reading-editions' IS NULL OR jsonb_typeof(feature_previews->'reading-editions')='boolean')
  AND (feature_previews->'ask-across-stories' IS NULL OR jsonb_typeof(feature_previews->'ask-across-stories')='boolean')
);
ALTER TABLE ask_requests ADD COLUMN source_event_ids uuid[] NOT NULL DEFAULT '{}'
  CHECK (cardinality(source_event_ids) <= 8);
-- Older writers cannot accept an answer after silently omitting selected evidence.
CREATE FUNCTION require_selected_ask_context() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.state='answered' AND cardinality(NEW.source_event_ids)>0 AND NOT EXISTS (
    SELECT 1 FROM ask_context_receipts c WHERE c.organization_id=NEW.organization_id
      AND c.id=NEW.context_receipt_id AND c.ask_id=NEW.id AND c.actor_id=NEW.target_actor_id
      AND c.markdown IS NOT NULL AND c.event_ids @> NEW.source_event_ids
  ) THEN
    RAISE EXCEPTION 'A selected-source answer requires its complete live context receipt'
      USING ERRCODE='23514', CONSTRAINT='selected_ask_context_required';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER require_selected_ask_context BEFORE UPDATE OF state,context_receipt_id ON ask_requests
FOR EACH ROW EXECUTE FUNCTION require_selected_ask_context();
