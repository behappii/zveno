CREATE TABLE IF NOT EXISTS themes (
  name text PRIMARY KEY,
  version text NOT NULL,
  manifest jsonb NOT NULL,
  installed_at timestamptz NOT NULL DEFAULT now()
);
