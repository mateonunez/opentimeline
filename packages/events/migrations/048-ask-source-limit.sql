-- An Ask selects up to fifteen sources (ADR 0048), as the API has validated since Ask anywhere; migration 021 still
-- capped the column at eight, so a ninth source failed as an unavailable database. Widening the check is additive.
ALTER TABLE ask_requests DROP CONSTRAINT ask_requests_source_event_ids_check;
ALTER TABLE ask_requests ADD CONSTRAINT ask_requests_source_event_ids_check CHECK (cardinality(source_event_ids) <= 15);
