ALTER TABLE dispatch_decisions ADD COLUMN fulfillment_stage TEXT
  CHECK (fulfillment_stage IN ('out', 'done'));
