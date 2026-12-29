-- Deletion is a reservation followed by storage I/O. Protect the reservation
-- itself, including races with a snapshot that is still being committed.
ALTER TABLE media ADD CONSTRAINT media_id_deleting_unique UNIQUE (id, deleting);

CREATE TABLE extension_retained_media (
  package_key text NOT NULL CHECK (package_key ~ '^(module|plugin)/[a-z][a-z0-9-]{0,63}$'),
  media_id integer NOT NULL,
  deleting boolean NOT NULL DEFAULT false CHECK (NOT deleting),
  PRIMARY KEY (media_id, package_key),
  FOREIGN KEY (media_id, deleting) REFERENCES media (id, deleting)
);

-- Keep the barrier independent of installed artifacts and the next release's
-- schema. Only the operator can create or remove the corresponding triggers.
CREATE TABLE extension_media_guards (
  table_name text PRIMARY KEY CHECK (table_name ~ '^[a-z][a-z0-9_]{0,62}$'),
  package_key text NOT NULL CHECK (package_key ~ '^(module|plugin)/[a-z][a-z0-9-]{0,63}$')
);

CREATE FUNCTION extension_guard_retained_media() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Cannot modify retained extension content';
END
$$;
REVOKE EXECUTE ON FUNCTION extension_guard_retained_media() FROM PUBLIC;
