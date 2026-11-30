CREATE TABLE IF NOT EXISTS dispatch_decisions (
  order_id TEXT PRIMARY KEY REFERENCES orders(order_id) ON DELETE CASCADE,
  decision TEXT NOT NULL CHECK (decision IN ('accepted', 'declined')),
  google_sub TEXT NOT NULL,
  decided_at INTEGER NOT NULL
);
