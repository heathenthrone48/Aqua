ALTER TABLE dispatch_decisions ADD COLUMN packed_items TEXT NOT NULL DEFAULT '[]';
ALTER TABLE dispatch_decisions ADD COLUMN accept_receipt TEXT;
CREATE INDEX IF NOT EXISTS idx_dispatch_accept_receipt ON dispatch_decisions(accept_receipt)
  WHERE accept_receipt IS NOT NULL;
