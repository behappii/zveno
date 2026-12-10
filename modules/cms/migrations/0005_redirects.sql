CREATE TABLE IF NOT EXISTS redirects (
  from_path text PRIMARY KEY,
  to_path text NOT NULL,
  code integer NOT NULL DEFAULT 301 CHECK (code = 301),
  entry_id integer NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  CHECK (from_path <> to_path)
);
CREATE INDEX IF NOT EXISTS redirects_entry_id_idx ON redirects(entry_id);
