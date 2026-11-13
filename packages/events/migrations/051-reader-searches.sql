-- What a person searched for (ADR 0080): their own words, private to their own For you, pruned after 7 days.
-- One row per reader and query, moved to the newest search; the vector is kept when the search computed one.
CREATE TABLE reader_searches (
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  query text NOT NULL CHECK (char_length(query) BETWEEN 1 AND 120),
  model text,
  embedding real[],
  searched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, actor_id, query),
  FOREIGN KEY (organization_id, actor_id) REFERENCES memberships (organization_id, actor_id),
  CHECK ((model IS NULL) = (embedding IS NULL))
);
CREATE INDEX reader_searches_recent ON reader_searches(organization_id, actor_id, searched_at DESC);
CREATE INDEX reader_searches_expiry ON reader_searches(searched_at);
