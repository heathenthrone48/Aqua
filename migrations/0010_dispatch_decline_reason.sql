ALTER TABLE dispatch_decisions ADD COLUMN decline_reason TEXT
  CHECK (decline_reason IS NULL OR (decision = 'declined' AND
    decline_reason IN ('out_of_stock', 'outside_area', 'not_reachable', 'other')));
