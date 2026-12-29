-- Operator only. Never store identity tokens, passwords, SQL text, user
-- content or catalog paths. Session IDs are opaque bindings, not bearer
-- credentials. Logout must remain possible while an update is queued.
CREATE TABLE extension_update_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_generation uuid NOT NULL REFERENCES extension_generations(id),
  site_id uuid NOT NULL,
  owner_id integer NOT NULL CHECK (owner_id > 0),
  owner_epoch uuid NOT NULL,
  session_id uuid NOT NULL,
  request jsonb NOT NULL CHECK (jsonb_typeof(request) = 'object'),
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  composition_digest text NOT NULL CHECK (composition_digest ~ '^[0-9a-f]{64}$'),
  target_digest text NOT NULL CHECK (target_digest ~ '^[0-9a-f]{64}$'),
  has_work boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '10 minutes'
);

ALTER TABLE extension_operations
  ADD COLUMN plan_id uuid UNIQUE REFERENCES extension_update_plans(id),
  ADD CONSTRAINT extension_update_shape CHECK (plan_id IS NULL OR (
    previous_generation IS NOT NULL AND target_generation IS NOT NULL
    AND previous_generation <> target_generation
    AND stage IN ('queued', 'draining', 'drained', 'backing-up', 'backed-up', 'migrating',
      'migrated', 'probing', 'verified', 'published', 'ready', 'recovery', 'aborted', 'restored')
    AND (stage IN ('queued', 'draining', 'drained', 'backing-up', 'recovery', 'aborted')
      OR (backup_ref IS NOT NULL AND backup_ref ~ '^[a-f0-9]{64}$'))
  ));

-- One database schema represents one installation. A stopped operator must
-- leave the slot occupied until an explicit, verified recovery decision.
CREATE UNIQUE INDEX extension_one_update_per_site ON extension_operations ((true))
  WHERE plan_id IS NOT NULL AND stage NOT IN ('ready', 'aborted', 'restored');

CREATE TABLE extension_update_events (
  sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operation_id uuid NOT NULL REFERENCES extension_operations(id),
  stage text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX extension_update_history ON extension_update_events (operation_id, sequence);
