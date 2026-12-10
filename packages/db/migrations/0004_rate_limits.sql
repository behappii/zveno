CREATE TABLE request_rate_limits (
  scope text NOT NULL,
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL CHECK (hits > 0),
  expires_at timestamptz NOT NULL,
  CONSTRAINT request_rate_limits_scope_key_window_unique UNIQUE(scope,key,window_start)
);
CREATE INDEX request_rate_limits_expires_at_idx ON request_rate_limits(expires_at);
