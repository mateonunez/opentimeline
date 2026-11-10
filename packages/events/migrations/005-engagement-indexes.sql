-- Event-level counts and acknowledgement disclosures must not scan the organization's full social history.
CREATE INDEX event_acknowledgements ON acknowledgements(organization_id,event_id,created_at DESC);
CREATE INDEX event_signal_counts ON signals(organization_id,event_id,kind);
