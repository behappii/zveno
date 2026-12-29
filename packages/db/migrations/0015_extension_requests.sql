-- Leave earlier rows and writers intact. The old shape has no session or
-- confirmed generation, so only rows with a command enter the operator queue.
ALTER TABLE extension_requests
  ALTER COLUMN plan_id DROP NOT NULL,
  ALTER COLUMN actor_id DROP NOT NULL,
  ALTER COLUMN package_key DROP NOT NULL,
  ALTER COLUMN version DROP NOT NULL,
  ALTER COLUMN action DROP NOT NULL,
  ALTER COLUMN created_at SET DEFAULT clock_timestamp(),
  ADD COLUMN site_id uuid,
  ADD COLUMN owner_id integer CHECK (owner_id > 0),
  ADD COLUMN owner_epoch uuid,
  ADD COLUMN session_id uuid,
  ADD COLUMN command jsonb CHECK (jsonb_typeof(command) = 'object' AND octet_length(command::text) <= 1024),
  ADD COLUMN queue_number bigint GENERATED ALWAYS AS IDENTITY,
  ADD COLUMN processed_at timestamptz,
  ADD CONSTRAINT extension_request_shape CHECK (
    (num_nonnulls(plan_id, actor_id, package_key, version, action) = 5
      AND num_nonnulls(site_id, owner_id, owner_epoch, session_id, command, processed_at) = 0)
    OR
    (num_nonnulls(plan_id, actor_id, package_key, version, action) = 0
      AND num_nonnulls(site_id, owner_id, owner_epoch, session_id, command) = 5)
  );

-- A hard limit even if the operator is offline. The identity belongs to
-- PostgreSQL. Releasing a slot is an operator-only action.
CREATE UNIQUE INDEX extension_inbox_slot ON extension_requests ((queue_number % 128))
  WHERE command IS NOT NULL AND processed_at IS NULL;
CREATE INDEX extension_inbox_completed ON extension_requests (processed_at)
  WHERE processed_at IS NOT NULL;

CREATE TABLE extension_request_results (
  request_id uuid PRIMARY KEY REFERENCES extension_requests(id) ON DELETE CASCADE,
  binding text NOT NULL CHECK (binding ~ '^[0-9a-f]{64}$'),
  plan_id uuid UNIQUE,
  reply jsonb NOT NULL CHECK (jsonb_typeof(reply) = 'object')
);

-- Keep only the extra consent bit needed to match a retry after the
-- short-lived preview is pruned. NULL denotes a non-inbox operation.
ALTER TABLE extension_operations ADD COLUMN confirmed_grants boolean
  CHECK (confirmed_grants IS NULL OR plan_id IS NOT NULL);

-- The view owner reads the journal. Only show validated managed actions.
CREATE VIEW extension_operation_status WITH (security_barrier = true) AS
  SELECT o.id, o.stage, o.previous_generation AS generation, o.target_generation AS target,
         p.request ->> 'action' AS action, p.request ->> 'key' AS key
  FROM extension_operations o JOIN extension_update_plans p ON p.id = o.plan_id
  WHERE o.previous_generation = p.source_generation AND o.plan_digest = p.digest
    AND o.actor_id = p.owner_id::text;
