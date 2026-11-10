-- Story briefs were removed in 0.2.0 (ADR 0045) and the owner chose to delete their data.
DROP TRIGGER IF EXISTS redact_story_briefs ON events;
DROP FUNCTION IF EXISTS redact_story_briefs();
DROP TABLE IF EXISTS story_briefs;
-- Previews come and go with the catalog in code; the column only guarantees boolean choices.
UPDATE memberships SET feature_previews = feature_previews - ARRAY['story-briefs','reading-editions','ask-across-stories'];
ALTER TABLE memberships DROP CONSTRAINT feature_preview_shape;
ALTER TABLE memberships ADD CONSTRAINT feature_preview_shape CHECK (
  jsonb_typeof(feature_previews)='object'
  AND NOT jsonb_path_exists(feature_previews, '$.* ? (@.type() != "boolean")')
);
