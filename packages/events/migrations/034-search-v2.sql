-- Search v2 (ADR 0054): one stored, weighted document per contribution with exact tokens and English stems;
-- pg_trgm's strict_word_similarity answers close spellings when nothing else matched. Both extensions ship with PostgreSQL
-- and are trusted; they live in public so every schema (including isolated test schemas) shares one copy.
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;

-- Exact tokens that ignore accents: "perche" finds "perché".
CREATE TEXT SEARCH CONFIGURATION timeline_simple (COPY = pg_catalog.simple);
ALTER TEXT SEARCH CONFIGURATION timeline_simple
  ALTER MAPPING FOR asciiword, asciihword, hword_asciipart, word, hword, hword_part WITH public.unaccent, pg_catalog.simple;

-- Title A, topics B, body D; each part carries exact tokens (prefix-searchable) and English stems (profiles ~ profile).
CREATE FUNCTION search_document(title text, topics text[], body text) RETURNS tsvector LANGUAGE sql STABLE PARALLEL SAFE
AS $$
  SELECT setweight(to_tsvector('timeline_simple', COALESCE(title, '')) || to_tsvector('english', COALESCE(title, '')), 'A')
    || setweight(to_tsvector('timeline_simple', array_to_string(topics, ' ')) || to_tsvector('english', array_to_string(topics, ' ')), 'B')
    || setweight(to_tsvector('timeline_simple', body) || to_tsvector('english', body), 'D')
$$;

ALTER TABLE events ADD COLUMN search_vector tsvector NOT NULL DEFAULT ''::tsvector;
UPDATE events SET search_vector = search_document(presentation->>'title', topics, search_text);

CREATE FUNCTION event_search_vector() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.search_vector := search_document(NEW.presentation->>'title', NEW.topics, NEW.search_text);
  RETURN NEW;
END $$;
CREATE TRIGGER event_search_vector BEFORE INSERT OR UPDATE OF search_text, topics, presentation ON events
  FOR EACH ROW EXECUTE FUNCTION event_search_vector();

CREATE INDEX event_search_vector ON events USING gin (search_vector);
DROP INDEX event_search;

-- A reader's words as a query: every word must match, as a prefix of an exact token or as an English stem. any_word
-- relaxes it to any word. Words are already reduced to letters, digits and . _ # - by the caller.
CREATE FUNCTION search_words(words text[], any_word boolean) RETURNS tsquery LANGUAGE plpgsql STABLE PARALLEL SAFE AS $$
DECLARE
  result tsquery;
  part tsquery;
  word text;
BEGIN
  FOREACH word IN ARRAY words LOOP
    -- Short words match exactly: "qa" must not find every word that starts with qa.
    part := to_tsquery('timeline_simple', quote_literal(word) || CASE WHEN char_length(word) >= 3 THEN ':*' ELSE '' END);
    IF numnode(to_tsquery('english', quote_literal(word))) > 0 THEN
      part := part || to_tsquery('english', quote_literal(word));
    END IF;
    CONTINUE WHEN numnode(part) = 0;
    result := CASE WHEN result IS NULL THEN part WHEN any_word THEN result || part ELSE result && part END;
  END LOOP;
  RETURN result;
END $$;

-- Aggregate counts only: how many searches ran, found nothing, or needed a fallback. Never the words searched.
CREATE TABLE search_stats (
  organization_id uuid NOT NULL REFERENCES organizations,
  day date NOT NULL DEFAULT current_date,
  searches integer NOT NULL DEFAULT 0,
  any_word integer NOT NULL DEFAULT 0,
  close_spelling integer NOT NULL DEFAULT 0,
  empty integer NOT NULL DEFAULT 0,
  PRIMARY KEY (organization_id, day)
);
