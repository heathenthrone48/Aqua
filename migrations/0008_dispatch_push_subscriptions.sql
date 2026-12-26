CREATE TABLE IF NOT EXISTS dispatch_push_subscriptions (
  endpoint TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT NOT NULL REFERENCES auth_sessions(token_hash) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS dispatch_push_by_session ON dispatch_push_subscriptions (token_hash);
