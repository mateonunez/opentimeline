-- Additive indexes: no content rewrite, new tracker or persisted interest profile.
CREATE FUNCTION normalized_topics(text[]) RETURNS text[] LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT ARRAY(SELECT DISTINCT lower(topic) FROM unnest($1) topic ORDER BY lower(topic)) $$;
CREATE INDEX event_topic_search ON events USING gin(normalized_topics(topics))
 WHERE deleted_at IS NULL AND parent_id IS NULL;
CREATE INDEX reader_recent_signals ON signals(organization_id,actor_id,created_at DESC,event_id,kind);
