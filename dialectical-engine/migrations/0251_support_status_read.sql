-- 0251 · The help chat's settings are read by their own rows (migrations/lineage/README.md "The help chat's settings read by
-- their own rows (0251)").
--
-- Plain words. The API answers the help chat only while it reads the help chat's settings as sound. It reads them through
-- register.read_support_configuration_status() (0055), on its own small pool that cancels any statement after 700 ms. Until
-- this step that read also worked out the hash of the WHOLE register version again, every second, re-reading each row's JSON
-- with the register's own canonical parser (register._snapshot_sha256). That parser is written in PL/pgSQL and walks the text
-- one character at a time, so its cost grows with every row of the register, not only with the help chat's sixteen. On a
-- register of about a hundred rows and seventy thousand characters the read takes about one and a half seconds; the pool cancels
-- it each time and the help chat stays switched off. A test register is small, so no test saw it.
--
-- The whole register's hash is checked where it matters, when a version is written: register._register_version_seal_guard
-- (0055) works it out again and refuses a seal whose stored hash differs, and register._assert_register_base_integrity (0055)
-- works out the base version's hash again before anything is built on it. A sealed version cannot change after that: triggers
-- refuse UPDATE, DELETE and TRUNCATE on its rows and on its version row (0000, 0056), and 0055's row guard refuses a new row for
-- it; only a superuser who switches those triggers off could change one, and such a hand could rewrite the stored hash as well.
-- What the help chat uses is its sixteen rows, and their own hash is still worked out again on every read.
--
-- So the read keeps every other part of its check and drops only that one term. integrity_valid is still true only when:
--   the activation marker has a known schema version, is an object with exactly its eight fields, names this version, its
--   source and its recorded time;
--   the version's stored row count is the number of its rows;
--   the sixteen help chat rows are all there;
--   the hash of those sixteen rows, worked out again now, is the one the marker carries.
-- Its signature, result columns, owner, SECURITY DEFINER, volatility, search_path and grants do not change: CREATE OR REPLACE
-- keeps the owner and the grants, and the check at the end of this step refuses to apply if any of them differs. The release
-- before reads the same columns from it, so it may run on this database too.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
--   drained         it replaces 0055's function in place, which an expand step may not do; no table, column, index, trigger
--                   or grant changes, and the release before reads the same columns from it.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: one CREATE OR REPLACE FUNCTION and a read-only check.

-- 1. The read, without the whole register's hash ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION register.read_support_configuration_status()
RETURNS TABLE (
  support_register_version text,
  schema_version integer,
  integrity_valid boolean,
  base_register_version text,
  publication_id uuid,
  request_sha256 text,
  snapshot_sha256 text,
  support_snapshot_sha256 text,
  changed_keys text[],
  source_ref text,
  recorded_at timestamptz,
  configuration jsonb
)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, register
AS $function$
  WITH current_version AS (
    SELECT register._current_support_register_version() AS register_version
  ), selected AS (
    SELECT version.*,marker.value_json AS marker_value,marker.source_ref AS marker_source
    FROM current_version
    JOIN register.register_version AS version USING (register_version)
    JOIN register.register_row AS marker
      ON marker.register_version = version.register_version
     AND marker.row_key = 'supportActivation'
  ), annotated AS (
    SELECT selected.*,
      CASE
        WHEN pg_catalog.jsonb_typeof(selected.marker_value -> 'schema_version') = 'number'
          AND (selected.marker_value ->> 'schema_version')::numeric
            = pg_catalog.trunc((selected.marker_value ->> 'schema_version')::numeric)
          AND (selected.marker_value ->> 'schema_version')::numeric
            BETWEEN 1 AND 2147483647
        THEN (selected.marker_value ->> 'schema_version')::integer
        ELSE NULL
      END AS marker_schema_version
    FROM selected
  )
  SELECT annotated.register_version::text,
    annotated.marker_schema_version,
    (
      annotated.marker_schema_version IS NOT NULL
      AND annotated.row_count = (
        SELECT count(*)::integer
        FROM register.register_row AS counted
        WHERE counted.register_version = annotated.register_version
      )
      AND pg_catalog.jsonb_typeof(annotated.marker_value) = 'object'
      AND (
        SELECT count(*) FROM pg_catalog.jsonb_object_keys(annotated.marker_value)
      ) = 8
      AND annotated.marker_value ?& ARRAY[
        'kind','schema_version','target_register_version',
        'previous_support_register_version','support_snapshot_sha256',
        'changed_keys','source_ref','recorded_at'
      ]
      AND annotated.marker_value ->> 'kind' = 'SUPPORT_CONFIGURATION_ACTIVATION'
      AND annotated.marker_value ->> 'target_register_version'
        = annotated.register_version::text
      AND annotated.marker_value ->> 'support_snapshot_sha256'
        = register._support_snapshot_sha256(annotated.register_version)
      AND annotated.marker_value ->> 'source_ref' = annotated.marker_source
      AND annotated.marker_value -> 'recorded_at' = pg_catalog.to_jsonb(annotated.recorded_at)
      AND (
        SELECT count(*) FROM register.register_row AS support_row
        WHERE support_row.register_version = annotated.register_version
          AND support_row.row_key = ANY(register._support_keys())
      ) = 16
    ),
    annotated.base_register_version::text,
    annotated.publication_id,
    annotated.request_sha256::text,
    annotated.snapshot_sha256::text,
    annotated.marker_value ->> 'support_snapshot_sha256',
    CASE
      WHEN pg_catalog.jsonb_typeof(annotated.marker_value -> 'changed_keys') = 'array'
      THEN ARRAY(
        SELECT value
        FROM pg_catalog.jsonb_array_elements_text(
          annotated.marker_value -> 'changed_keys'
        ) AS changed(value)
      )
      ELSE NULL::text[]
    END,
    annotated.marker_source,
    annotated.recorded_at,
    (
      SELECT pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'row_key',row.row_key,
          'value_json_text',register.canonical_json_text(row.value_json::text),
          'source_ref',row.source_ref
        ) ORDER BY pg_catalog.convert_to(row.row_key, 'UTF8')
      )
      FROM register.register_row AS row
      WHERE row.register_version = annotated.register_version
        AND row.row_key = ANY(register._support_keys())
    )
  FROM annotated
$function$;

-- 2. Nothing else moved ----------------------------------------------------------------------------------------------------------
-- The replaced function keeps 0055's owner, definer flag, volatility and search_path, and its grants: the API's role and the
-- support operator may run it, PUBLIC may not. The step refuses to apply where any of that differs.
DO $support_status_read_kept$
DECLARE
  v_function regprocedure := 'register.read_support_configuration_status()'::regprocedure;
  v_owner name;
  v_definer boolean;
  v_volatility "char";
  v_config text[];
  v_public boolean;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner), p.prosecdef, p.provolatile, p.proconfig
    INTO STRICT v_owner, v_definer, v_volatility, v_config
    FROM pg_catalog.pg_proc AS p WHERE p.oid = v_function;
  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS p,
      LATERAL pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) AS acl
    WHERE p.oid = v_function AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
  ) INTO v_public;
  IF v_owner <> 'debateai_register_publication_owner'
    OR NOT v_definer
    OR v_volatility <> 'v'
    OR v_config IS DISTINCT FROM ARRAY['search_path=pg_catalog, register']::text[]
    OR v_public
    OR NOT pg_catalog.has_function_privilege('debateai_runtime', v_function, 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('debateai_support_config_operator', v_function, 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'SUPPORT_STATUS_READ_DEFINITION_DRIFT';
  END IF;
END
$support_status_read_kept$;
