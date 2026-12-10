ALTER TABLE entries ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);
UPDATE entries SET updated_at = date_trunc('milliseconds', updated_at);
