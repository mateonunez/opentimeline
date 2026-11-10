ALTER TABLE memberships ADD COLUMN feature_previews jsonb NOT NULL DEFAULT '{}';
ALTER TABLE memberships ADD CONSTRAINT feature_preview_shape CHECK (
  jsonb_typeof(feature_previews)='object'
  AND feature_previews - ARRAY['story-briefs','reading-editions'] = '{}'::jsonb
  AND (feature_previews->'story-briefs' IS NULL OR jsonb_typeof(feature_previews->'story-briefs')='boolean')
  AND (feature_previews->'reading-editions' IS NULL OR jsonb_typeof(feature_previews->'reading-editions')='boolean')
);
