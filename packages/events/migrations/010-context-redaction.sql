-- Keep deletion retention correct even for a writer that does not know about context receipts.
CREATE FUNCTION redact_ask_context() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE ask_context_receipts SET markdown=NULL
    WHERE organization_id=NEW.organization_id AND event_ids @> ARRAY[NEW.id];
  RETURN NEW;
END;
$$;
CREATE TRIGGER redact_ask_context_after_deletion AFTER UPDATE OF deleted_at ON events
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION redact_ask_context();
ALTER TABLE ask_context_receipts ADD CONSTRAINT ask_context_request_fk
  FOREIGN KEY (organization_id,ask_id) REFERENCES ask_requests(organization_id,id);
