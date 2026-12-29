-- Only for the dedicated cluster in compose.deploy.yml. Keep the original
-- bootstrap role for existing volumes, but never give it to the application.
-- Transaction sampling is decided at BEGIN. This psql session is dedicated to bootstrap.
SET log_transaction_sample_rate = 0;
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL password_encryption = 'scram-sha-256';
SET LOCAL log_statement = 'none';
SET LOCAL log_min_duration_statement = -1;
SET LOCAL log_min_duration_sample = -1;
SET LOCAL debug_print_parse = off;
SET LOCAL debug_print_rewritten = off;
SET LOCAL debug_print_plan = off;
SET LOCAL log_min_error_statement = 'panic';
SELECT pg_advisory_xact_lock(hashtextextended('zveno:deploy-roles', 0));
SELECT pg_advisory_xact_lock(hashtextextended('zveno:migrations:public', 0));

\getenv admin_password PGPASSWORD
\getenv owner_password ZVENO_OWNER_PASSWORD
\getenv app_password ZVENO_APP_PASSWORD
SELECT :'owner_password' ~ '^[0-9a-f]{64}$' AND :'app_password' ~ '^[0-9a-f]{64}$'
  AND :'owner_password' <> :'app_password'
  AND :'admin_password' NOT IN (:'owner_password', :'app_password') AS distinct_secrets \gset
\if :distinct_secrets
\else
  DO $$ BEGIN RAISE EXCEPTION 'Generate distinct owner and app passwords using openssl rand -hex 32'; END $$;
\endif

DO $$
DECLARE
  target text;
  relation record;
BEGIN
  IF current_database() <> 'zveno' OR current_user <> 'zveno' THEN
    RAISE EXCEPTION 'Expected the dedicated Zveno deployment database';
  END IF;
  FOREACH target IN ARRAY ARRAY['zveno_owner', 'zveno_app'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = target) THEN
      IF EXISTS (
        SELECT FROM pg_roles r WHERE rolname = target AND (
          shobj_description(r.oid, 'pg_authid') IS DISTINCT FROM 'Zveno Compose role v1'
          OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls
          OR EXISTS (SELECT FROM pg_auth_members WHERE member = r.oid OR roleid = r.oid)
        )
      ) THEN
        RAISE EXCEPTION 'Unexpected existing role %. Review role ownership and membership.', target;
      END IF;
    ELSE
      EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', target);
      EXECUTE format('COMMENT ON ROLE %I IS %L', target, 'Zveno Compose role v1');
    END IF;
  END LOOP;

  -- Move only public tables and sequences of the previous single-role deployment.
  -- ALTER TABLE also transfers ownership of attached serial/identity sequences.
  FOR relation IN
    SELECT c.relname, c.relkind FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relowner = 'zveno'::regrole
      AND c.relkind IN ('r', 'p', 'S')
      AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_class'::regclass
        AND d.objid = c.oid AND (d.deptype = 'e' OR (c.relkind = 'S' AND d.deptype IN ('a', 'i'))))
  LOOP
    EXECUTE format('ALTER %s public.%I OWNER TO zveno_owner',
      CASE WHEN relation.relkind = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, relation.relname);
  END LOOP;
END $$;

ALTER ROLE zveno_owner PASSWORD :'owner_password';
ALTER ROLE zveno_app PASSWORD :'app_password';
ALTER DATABASE zveno OWNER TO zveno_owner;
REVOKE CREATE, TEMPORARY ON DATABASE zveno FROM PUBLIC, zveno_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC, zveno_app;
GRANT USAGE, CREATE ON SCHEMA public TO zveno_owner;
GRANT CONNECT ON DATABASE zveno TO zveno_app;
GRANT USAGE ON SCHEMA public TO zveno_app;

-- A dump restored with --no-acl still inherits the restoring owner's
-- defaults. Remove legacy defaults before import, without installing any
-- objects in an empty target. The operator reapplies grants after migration.
ALTER DEFAULT PRIVILEGES FOR ROLE zveno_owner REVOKE ALL ON TABLES FROM PUBLIC, zveno_app;
ALTER DEFAULT PRIVILEGES FOR ROLE zveno_owner REVOKE ALL ON SEQUENCES FROM PUBLIC, zveno_app;
ALTER DEFAULT PRIVILEGES FOR ROLE zveno_owner IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, zveno_app;
ALTER DEFAULT PRIVILEGES FOR ROLE zveno_owner IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, zveno_app;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, zveno_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, zveno_app;
COMMIT;
