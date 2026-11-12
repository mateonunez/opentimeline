-- Continue reading on feed cards (shown, opened in place, collapsed, story opened), per organization, day and surface.
-- Totals only: no reader is stored, so `pnpm feed:report` can show them without exposing anyone.
CREATE TABLE card_stats (
  organization_id uuid NOT NULL REFERENCES organizations,
  day date NOT NULL DEFAULT current_date,
  surface text NOT NULL CHECK (surface IN ('for-you', 'latest', 'following', 'saved', 'space', 'profile', 'search')),
  shown integer NOT NULL DEFAULT 0,
  expanded integer NOT NULL DEFAULT 0,
  collapsed integer NOT NULL DEFAULT 0,
  opened integer NOT NULL DEFAULT 0,
  PRIMARY KEY (organization_id, day, surface)
);
