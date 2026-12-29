-- Legacy journal entries have no checksum and must never be renamed or replayed.
CREATE TABLE extension_migrations (
  package_key text NOT NULL REFERENCES extension_publishers(package_key),
  position integer NOT NULL CHECK (position >= 0),
  migration_id text NOT NULL,
  journal_id text NOT NULL UNIQUE,
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  PRIMARY KEY (package_key, migration_id),
  UNIQUE (package_key, position)
);

CREATE TABLE extension_adoptions (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  generation_id uuid NOT NULL REFERENCES extension_generations(id),
  source_hash text NOT NULL CHECK (source_hash ~ '^[a-f0-9]{64}$'),
  plan_digest text NOT NULL CHECK (plan_digest ~ '^[a-f0-9]{64}$'),
  backup_ref text NOT NULL CHECK (backup_ref ~ '^[a-f0-9]{64}$'),
  pinned_builtin boolean NOT NULL,
  adopted_at timestamptz NOT NULL DEFAULT now()
);

-- Local, operator-approved rules remain usable after the application has
-- forgotten a package. No policy is inferred from an uploaded descriptor.
CREATE TABLE extension_media_policies (
  package_key text PRIMARY KEY REFERENCES extension_data_policies(package_key),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  policy jsonb NOT NULL CHECK (jsonb_typeof(policy) = 'object')
);
