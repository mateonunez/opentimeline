ALTER TABLE tokens ADD COLUMN scopes text[];
ALTER TABLE tokens ADD CONSTRAINT token_scopes_valid CHECK (
  scopes IS NULL OR (
    cardinality(scopes) BETWEEN 1 AND 4
    AND scopes <@ ARRAY['read','publish','participate','respond']::text[]
    AND array_position(scopes, NULL) IS NULL
    AND scopes @> ARRAY['read']::text[]
  )
);
