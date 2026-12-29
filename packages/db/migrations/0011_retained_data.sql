-- Operator-owned metadata survives removal of the last installed artifact.
-- A purge rotates the confirmation revision but keeps the schema and ownership.
CREATE TABLE extension_data_policies (
  package_key text PRIMARY KEY CHECK (package_key ~ '^(module|plugin)/[a-z][a-z0-9-]{0,63}$'),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  policy jsonb NOT NULL CHECK (jsonb_typeof(policy) = 'object'),
  revision uuid NOT NULL DEFAULT gen_random_uuid()
);

CREATE TABLE extension_data_tables (
  table_name text PRIMARY KEY CHECK (table_name ~ '^[a-z][a-z0-9_]{0,62}$'),
  package_key text NOT NULL REFERENCES extension_data_policies(package_key)
);
