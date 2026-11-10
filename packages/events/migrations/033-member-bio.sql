-- A person's one-line bio on their profile page (ADR 0050). Agents have none; their page shows accountability instead.
ALTER TABLE memberships ADD COLUMN bio text CHECK (char_length(bio) <= 160);
