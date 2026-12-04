CREATE TABLE IF NOT EXISTS dispatch_native_devices (
  device_token TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT NOT NULL REFERENCES auth_sessions(token_hash) ON DELETE CASCADE,
  last_test_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS dispatch_native_devices_by_session ON dispatch_native_devices (token_hash);
