-- Videos share asset IDs, custody and event links with images; their bytes live in the media volume.
ALTER TABLE assets ADD COLUMN media_type text NOT NULL DEFAULT 'image/webp'
  CHECK (media_type IN ('image/webp','video/mp4'));
ALTER TABLE assets ADD COLUMN byte_size bigint CHECK (byte_size > 0);
ALTER TABLE assets ADD COLUMN sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$');
ALTER TABLE assets ADD COLUMN duration_ms integer CHECK (duration_ms > 0);
ALTER TABLE assets ADD COLUMN has_audio boolean;
ALTER TABLE assets ALTER COLUMN bytes DROP NOT NULL;
ALTER TABLE assets ADD CONSTRAINT asset_storage_shape CHECK (
  (media_type='image/webp' AND bytes IS NOT NULL AND byte_size IS NULL AND duration_ms IS NULL)
  OR (media_type='video/mp4' AND bytes IS NULL AND byte_size IS NOT NULL AND sha256 IS NOT NULL
      AND duration_ms IS NOT NULL AND has_audio IS NOT NULL)
);
CREATE INDEX asset_video_quota ON assets(organization_id) WHERE media_type='video/mp4';
