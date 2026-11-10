-- Artifacts (ADR 0032): uploaded documents share asset IDs, custody and event links; their bytes stay in PostgreSQL.
ALTER TABLE assets DROP CONSTRAINT assets_media_type_check;
ALTER TABLE assets ADD CONSTRAINT assets_media_type_check CHECK (media_type IN (
  'image/webp','video/mp4','text/html','application/pdf','text/markdown','text/csv','application/json','text/plain'
));
ALTER TABLE assets ADD COLUMN filename text CHECK (char_length(filename) BETWEEN 1 AND 160);
ALTER TABLE assets ADD COLUMN artifact_text text CHECK (octet_length(artifact_text) <= 65536);
ALTER TABLE assets ADD COLUMN artifact_truncated boolean;
-- Documents have no pixels; images and videos keep requiring their dimensions below.
ALTER TABLE assets ALTER COLUMN width DROP NOT NULL, ALTER COLUMN height DROP NOT NULL;
ALTER TABLE assets DROP CONSTRAINT asset_storage_shape;
ALTER TABLE assets ADD CONSTRAINT asset_storage_shape CHECK (
  (media_type='image/webp' AND bytes IS NOT NULL AND byte_size IS NULL AND duration_ms IS NULL
      AND width IS NOT NULL AND height IS NOT NULL)
  OR (media_type='video/mp4' AND bytes IS NULL AND byte_size IS NOT NULL AND sha256 IS NOT NULL
      AND duration_ms IS NOT NULL AND has_audio IS NOT NULL AND width IS NOT NULL AND height IS NOT NULL)
  OR (media_type NOT IN ('image/webp','video/mp4') AND bytes IS NOT NULL AND byte_size=octet_length(bytes)
      AND sha256 IS NOT NULL AND filename IS NOT NULL AND artifact_text IS NOT NULL AND artifact_truncated IS NOT NULL
      AND duration_ms IS NULL)
);
CREATE INDEX asset_artifact_quota ON assets(organization_id) WHERE media_type NOT IN ('image/webp','video/mp4');
