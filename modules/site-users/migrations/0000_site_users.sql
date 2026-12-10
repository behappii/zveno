CREATE TABLE site_users (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE site_user_sessions (
  token_hash text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES site_users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE INDEX site_user_sessions_expires_at_idx ON site_user_sessions (expires_at);
