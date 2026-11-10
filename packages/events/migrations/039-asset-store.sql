-- Image and artifact bytes move to the asset store (ADR 0066): a row keeps its size and checksum, and its bytes may be
-- NULL once they live in the store. Rows written before keep their bytes until `pnpm assets:offload` moves them.
ALTER TABLE assets DROP CONSTRAINT asset_storage_shape;
ALTER TABLE assets ADD CONSTRAINT asset_storage_shape CHECK (
  (media_type='image/webp' AND duration_ms IS NULL AND width IS NOT NULL AND height IS NOT NULL
      AND ((bytes IS NOT NULL AND byte_size IS NULL)
        OR (bytes IS NULL AND byte_size IS NOT NULL AND sha256 IS NOT NULL)))
  OR (media_type='video/mp4' AND bytes IS NULL AND byte_size IS NOT NULL AND sha256 IS NOT NULL
      AND duration_ms IS NOT NULL AND has_audio IS NOT NULL AND width IS NOT NULL AND height IS NOT NULL)
  OR (media_type NOT IN ('image/webp','video/mp4') AND byte_size IS NOT NULL AND (bytes IS NULL OR byte_size=octet_length(bytes))
      AND sha256 IS NOT NULL AND filename IS NOT NULL AND artifact_text IS NOT NULL AND artifact_truncated IS NOT NULL
      AND duration_ms IS NULL)
);
