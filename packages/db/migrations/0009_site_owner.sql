-- Leave existing logins alone. A session can carry an owner epoch only after
-- the operator has explicitly assigned an administrator and they log in again.
ALTER TABLE sessions ADD COLUMN owner_epoch uuid;

-- A role downgrade, account removal or ID change must revoke ownership even
-- outside the CLI. A composite FK does this without a SECURITY DEFINER hook on
-- users. Restoring the old role or reusing the numeric ID cannot undo it.
ALTER TABLE users ADD CONSTRAINT extension_owner_role_key UNIQUE (id, role);
CREATE TABLE extension_site (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  site_id uuid NOT NULL DEFAULT gen_random_uuid(),
  owner_id integer,
  owner_role text,
  epoch uuid NOT NULL DEFAULT gen_random_uuid(),
  actor_id text,
  CHECK (owner_role IS NOT DISTINCT FROM CASE WHEN owner_id IS NOT NULL THEN 'admin' END),
  FOREIGN KEY (owner_id, owner_role) REFERENCES users (id, role)
    ON UPDATE SET NULL ON DELETE SET NULL
);
INSERT INTO extension_site DEFAULT VALUES;

CREATE TABLE extension_owner_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  previous_owner_id integer,
  owner_id integer,
  epoch uuid NOT NULL UNIQUE,
  actor_id text NOT NULL CHECK (
    actor_id = 'system:revoked' OR actor_id COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'
  ),
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION extension_change_owner() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP <> 'UPDATE' OR NEW.site_id <> OLD.site_id THEN
    RAISE EXCEPTION 'Immutable site identity';
  END IF;
  -- The operator supplies a fresh epoch. FK actions only clear the two
  -- referencing columns, so generate an independent epoch for them here.
  IF NEW.epoch = OLD.epoch THEN
    IF OLD.owner_id IS NULL OR NEW.owner_id IS NOT NULL THEN
      RAISE EXCEPTION 'Missing new owner epoch';
    END IF;
    NEW.epoch := gen_random_uuid();
    NEW.actor_id := 'system:revoked';
  END IF;
  EXECUTE format('DELETE FROM %I.sessions WHERE user_id IN ($1, $2)', TG_TABLE_SCHEMA)
    USING OLD.owner_id, NEW.owner_id;
  EXECUTE format(
    'INSERT INTO %I.extension_owner_log (previous_owner_id, owner_id, epoch, actor_id) VALUES ($1, $2, $3, $4)',
    TG_TABLE_SCHEMA
  ) USING OLD.owner_id, NEW.owner_id, NEW.epoch, NEW.actor_id;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION extension_change_owner() FROM PUBLIC;
CREATE TRIGGER extension_change_owner BEFORE UPDATE OR DELETE ON extension_site
  FOR EACH ROW EXECUTE FUNCTION extension_change_owner();
CREATE TRIGGER extension_keep_site BEFORE TRUNCATE ON extension_site
  FOR EACH STATEMENT EXECUTE FUNCTION extension_change_owner();
