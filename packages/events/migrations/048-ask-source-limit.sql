-- An Ask selects up to fifteen sources (ADR 0048), as the API has validated since Ask anywhere; migration 021 still
-- capped the column at eight, so a ninth source failed as an unavailable database.
-- Wait at most 5 seconds for a lock. Every existing row satisfies the narrower check it replaces, so the wider one
-- skips the full scan (NOT VALID still applies to every new or updated row).
SET LOCAL lock_timeout = '5s';
ALTER TABLE ask_requests DROP CONSTRAINT ask_requests_source_event_ids_check,
 ADD CONSTRAINT ask_requests_source_event_ids_check CHECK (cardinality(source_event_ids) <= 15) NOT VALID;
