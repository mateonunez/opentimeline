CREATE INDEX ask_context_capture_age ON ask_context_receipts(created_at,organization_id,id);
CREATE INDEX ask_context_receipt_lookup ON ask_requests(organization_id,context_receipt_id)
  WHERE context_receipt_id IS NOT NULL;
