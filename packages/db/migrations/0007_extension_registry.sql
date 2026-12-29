-- Reserve extension_* for operator-controlled data. An explicit publisher
-- decision must outlive removal of a package from the active generation.
CREATE TABLE extension_publishers (
  package_key text PRIMARY KEY CHECK (package_key ~ '^(module|plugin|theme)/[a-z][a-z0-9-]{0,63}$'),
  publisher text NOT NULL CHECK (publisher ~ '^[a-z][a-z0-9-]{0,63}$')
);

CREATE TABLE extension_versions (
  package_key text NOT NULL CHECK (package_key ~ '^(module|plugin|theme)/[a-z][a-z0-9-]{0,63}$'),
  version text NOT NULL,
  publisher text NOT NULL CHECK (publisher ~ '^[a-z][a-z0-9-]{0,63}$'),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest) = 'object'),
  PRIMARY KEY (package_key, version)
);

CREATE TABLE extension_generations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE extension_packages (
  generation_id uuid NOT NULL REFERENCES extension_generations(id),
  package_key text NOT NULL,
  version text NOT NULL,
  source text NOT NULL,
  enabled boolean NOT NULL,
  grants jsonb NOT NULL CHECK (jsonb_typeof(grants) = 'array'),
  position integer NOT NULL CHECK (position >= 0),
  PRIMARY KEY (generation_id, package_key),
  UNIQUE (generation_id, position),
  FOREIGN KEY (package_key, version) REFERENCES extension_versions(package_key, version)
);

CREATE TABLE extension_active (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  generation_id uuid NOT NULL REFERENCES extension_generations(id)
);

CREATE TABLE extension_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stage text NOT NULL,
  actor_id text NOT NULL,
  previous_generation uuid REFERENCES extension_generations(id),
  target_generation uuid REFERENCES extension_generations(id),
  plan_digest text NOT NULL CHECK (plan_digest ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  backup_ref text,
  result jsonb
);

-- A web request is untrusted input. It cannot change the approved plan,
-- commit a generation, set a journal stage, or assert an operation outcome.
CREATE TABLE extension_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL,
  actor_id text NOT NULL,
  package_key text NOT NULL CHECK (package_key ~ '^(module|plugin|theme)/[a-z][a-z0-9-]{0,63}$'),
  version text NOT NULL,
  action text NOT NULL CHECK (action IN ('install', 'update', 'enable', 'disable', 'remove', 'purge', 'rollback')),
  created_at timestamptz NOT NULL DEFAULT now()
);
