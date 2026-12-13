-- 0267 · A skipped turn on the team's list (migrations/lineage/README.md "A skipped turn on the team's list (0267)").
--
-- Plain words. In a debate several AI turns run. When our own code fails on one turn (while the turn is prepared, sent or read, or
-- after the AI answered, while its answer is filed), the runner skips only that turn and the debate goes on. Until this step such a
-- skip left a journal line only. From this step each skipped turn also gets one row the team's list of failures shows beside the
-- failed debates: the debate, the step, the turn (its call-site key), the real reason code and the place in our program, with the
-- outcome "turn skipped". A skipped turn is not a failure of the debate: no earlier reader sees these rows, so nothing lists the
-- debate as failed, offers Reopen or End, or sends the support email or the person's email for it.
--   core.run_turn_skip               one row per skipped turn of a run, never changed: the run, its work item, a running number, when,
--                                    the outcome (TURN_SKIPPED), the cause (IN_TURN: our code failed while the turn was prepared, sent
--                                    or read; NOT_SAVED: the AI answered and our code could not file its answer), the step
--                                    (MAKER_POSITION, EXPANSION or REVIEW), the error's code, the path, the turn's call-site key and
--                                    the place in our program (0254's rules for each). One row per turn: a retry or a Continue that
--                                    meets the same skip again adds none. Ids, codes, keys and positions only: nothing a person, a
--                                    page or an AI wrote. Kept 12 months, as 0257 keeps the failure rows, then retired.
--   core.record_run_turn_skip        the runner's writer (the cross-account marker): the new row's number, or null when that turn
--                                    already has its row.
--   core.skipped_turns_list_internal the rows of the last 1 to 30 UTC days (0257's day rule), newest first, at most 500, each with the
--                                    debate it belongs to and whether the run is a dig of it (0207's roots, as 0257's facts read them).
--   staff.read_skipped_turns         the team's door, word for word the rule of 0257's staff.read_failed_tasks: the Owner always; a
--                                    member the Owner gave "may read AI work" only while the server offers the reading; asked before
--                                    anything is read and again at the end.
--   core.retire_run_turn_skips       the API's twelve months' sweep (the cross-account marker), beside 0257's core.retire_run_failures.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new table, its guard's function and four new functions, which the release before never reads,
--                   writes or calls. No earlier table, function, CHECK or grant changes: 0207's ledger.ai_cost_roots and 0235's
--                   staff.ai_work_access_internal are called, not changed; the foreign key to core.run adds only the database's own
--                   internal triggers. 0254's core.run_failure and every reader of it (0257's list, mails and facts, 0258's door,
--                   0261's End) stay as they are, so a skipped turn never reads as a failed debate.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no login has any right on the new table; it is written and read only through the
--                   definers below.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier migration
-- defines, DROP TRIGGER IF EXISTS before CREATE TRIGGER on its own table, and core.install_truncate_guard (idempotent, 0056).

-- 1. The skipped turns of a run ------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS core.run_turn_skip (
  run_id uuid NOT NULL REFERENCES core.run(run_id),
  skip_no integer NOT NULL CONSTRAINT run_turn_skip_no_check CHECK (skip_no BETWEEN 1 AND 10000),
  work_item_id uuid NOT NULL,
  skipped_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  outcome text NOT NULL CONSTRAINT run_turn_skip_outcome_check CHECK (outcome = 'TURN_SKIPPED'),
  cause text NOT NULL CONSTRAINT run_turn_skip_cause_check CHECK (cause IN ('IN_TURN','NOT_SAVED')),
  step text NOT NULL CONSTRAINT run_turn_skip_step_check CHECK (step IN ('MAKER_POSITION','EXPANSION','REVIEW')),
  -- 0254's rules for a failure's code, path, call and place.
  code text NOT NULL CONSTRAINT run_turn_skip_code_check CHECK (code ~ '^[0-9A-Z_]{1,64}(:[0-9A-Z_]{1,64}){0,2}$'),
  path_ref text CONSTRAINT run_turn_skip_path_check CHECK (path_ref IS NULL OR path_ref ~ '^[\x21\x23-\x5b\x5d-\x7e]{1,150}$'),
  call_site_key text NOT NULL CONSTRAINT run_turn_skip_call_check CHECK (call_site_key ~ '^[\x21-\x7e]{1,200}$'),
  -- The place in our program: frames joined by newlines, each `file:line` or `file:line function`, printable characters only.
  place text NOT NULL DEFAULT '' CONSTRAINT run_turn_skip_place_check CHECK (octet_length(place) <= 2048 AND place ~ '^[\x20-\x7e\n]*$'),
  CONSTRAINT run_turn_skip_pkey PRIMARY KEY (run_id, skip_no),
  -- One row per turn: a retry or a Continue that meets the same skip again finds it.
  CONSTRAINT run_turn_skip_once UNIQUE (run_id, step, call_site_key),
  CONSTRAINT run_turn_skip_place_frames_check CHECK (place = '' OR pg_catalog.array_length(pg_catalog.string_to_array(place, E'\n'), 1) <= 8)
);
-- The Team page reads the last days' rows, and the retire sweep the oldest, by when they were written.
CREATE INDEX IF NOT EXISTS run_turn_skip_skipped_at_idx ON core.run_turn_skip (skipped_at);
SELECT core.install_truncate_guard('core.run_turn_skip');

-- Appended, never changed: every UPDATE is refused, and a DELETE only of a row older than 12 months (the retire sweep below; no login
-- holds DELETE on the table, so only that definer ever asks), as 0257's restated core.reject_run_failure_change().
CREATE OR REPLACE FUNCTION core.reject_run_turn_skip_change() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.skipped_at < pg_catalog.clock_timestamp() - interval '12 months' THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='RUN_TURN_SKIP_APPEND_ONLY';
END
$$;
DROP TRIGGER IF EXISTS reject_change ON core.run_turn_skip;
CREATE TRIGGER reject_change BEFORE UPDATE OR DELETE ON core.run_turn_skip FOR EACH ROW EXECUTE FUNCTION core.reject_run_turn_skip_change();

-- 2. The writer (the cross-account marker: the runner's login) -------------------------------------------------------------------
-- One skipped turn, under a lock of the run's own. A work item of another run, or a missing value, is refused (22023
-- RUN_TURN_SKIP_INPUT_INVALID); a value out of its column's rule is refused by its CHECK (23514). The new row's number, or null when
-- that turn (run, step, call-site key) already has its row, or when the run already holds 10,000 rows.
CREATE OR REPLACE FUNCTION core.record_run_turn_skip(p_run_id uuid, p_work_item_id uuid, p_step text, p_cause text, p_code text,
  p_path_ref text, p_call_site_key text, p_place text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_next integer;
  v_no integer;
BEGIN
  IF p_run_id IS NULL OR p_work_item_id IS NULL OR p_step IS NULL OR p_cause IS NULL OR p_code IS NULL OR p_call_site_key IS NULL
    OR NOT EXISTS (SELECT 1 FROM core.work_item AS item WHERE item.work_item_id = p_work_item_id AND item.run_id = p_run_id) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_TURN_SKIP_INPUT_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core:run-turn-skip:' || p_run_id::text, 0));
  SELECT COALESCE(pg_catalog.max(skip.skip_no), 0) + 1 INTO v_next FROM core.run_turn_skip AS skip WHERE skip.run_id = p_run_id;
  IF v_next > 10000 THEN RETURN NULL; END IF;
  INSERT INTO core.run_turn_skip (run_id, skip_no, work_item_id, outcome, cause, step, code, path_ref, call_site_key, place)
  VALUES (p_run_id, v_next, p_work_item_id, 'TURN_SKIPPED', p_cause, p_step, p_code, p_path_ref, p_call_site_key, COALESCE(p_place, ''))
  ON CONFLICT (run_id, step, call_site_key) DO NOTHING
  RETURNING skip_no INTO v_no;
  RETURN v_no;
END
$$;

-- 3. The list (the team's door below calls it as its owner) ------------------------------------------------------------------------
-- The skipped turns written in the last p_days UTC days (1 to 30, 0257's day rule), newest first, at most 500: [{run_id, skip_no,
-- work_item_id, skipped_at, outcome, cause, step, code, path_ref, call_site_key, place, debate_run_id, dig}]. debate_run_id is the
-- debate the run belongs to (itself, or a dig's root, by 0207's roots as 0257's facts read it); dig is whether the run is a dig of
-- it. Ids, codes, keys and positions only.
CREATE OR REPLACE FUNCTION core.skipped_turns_list_internal(p_days integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_from timestamptz;
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='SKIPPED_TURNS_INPUT_INVALID'; END IF;
  v_from := pg_catalog.date_trunc('day', pg_catalog.clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - pg_catalog.make_interval(days => p_days - 1);
  RETURN COALESCE((
    WITH listed AS MATERIALIZED (SELECT * FROM core.run_turn_skip AS recent WHERE recent.skipped_at >= v_from
        ORDER BY recent.skipped_at DESC, recent.run_id, recent.skip_no DESC LIMIT 500),
      roots AS MATERIALIZED (SELECT found.run_id, found.root_run_id
        FROM ledger.ai_cost_roots(ARRAY(SELECT DISTINCT listed.run_id FROM listed)) AS found)
    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', listed.run_id, 'skip_no', listed.skip_no,
        'work_item_id', listed.work_item_id, 'skipped_at', listed.skipped_at, 'outcome', listed.outcome, 'cause', listed.cause,
        'step', listed.step, 'code', listed.code, 'path_ref', listed.path_ref, 'call_site_key', listed.call_site_key, 'place', listed.place,
        'debate_run_id', COALESCE(roots.root_run_id, listed.run_id), 'dig', COALESCE(roots.root_run_id, listed.run_id) <> listed.run_id)
      ORDER BY listed.skipped_at DESC, listed.run_id, listed.skip_no DESC)
    FROM listed LEFT JOIN roots ON roots.run_id = listed.run_id), '[]'::jsonb);
END
$$;

-- 4. The team's door (debateai_billing_runtime; 0257's rule of staff.read_failed_tasks) -------------------------------------------
-- The Owner always; a member the Owner gave "may read AI work" only while the server offers the reading (p_offered). Asked before
-- anything is read and again at the end. {items}.
CREATE OR REPLACE FUNCTION staff.read_skipped_turns(p_context jsonb, p_token text, p_days integer, p_offered boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text; v_result jsonb;
BEGIN
 v_access := staff.ai_work_access_internal(p_context, p_token);
 IF v_access IS NULL OR (v_access = 'READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 v_result := pg_catalog.jsonb_build_object('items', core.skipped_turns_list_internal(p_days));
 IF staff.ai_work_access_internal(p_context, p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN v_result;
END $$;

-- 5. Twelve months (the API's sweep, the cross-account marker) -----------------------------------------------------------------------
-- At most p_limit (1 to 1000) rows older than 12 months go, oldest first; the guard above lets exactly those go and refuses any
-- younger one. How many rows went.
CREATE OR REPLACE FUNCTION core.retire_run_turn_skips(p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_TURN_SKIP_RETIRE_INVALID'; END IF;
  DELETE FROM core.run_turn_skip AS skip USING (SELECT old.run_id, old.skip_no FROM core.run_turn_skip AS old
    WHERE old.skipped_at < pg_catalog.clock_timestamp() - interval '12 months'
    ORDER BY old.skipped_at, old.run_id, old.skip_no LIMIT p_limit) AS due
  WHERE skip.run_id = due.run_id AND skip.skip_no = due.skip_no;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END
$$;

-- 6. One owner, and what it must be able to do ----------------------------------------------------------------------------------
-- The owner of 0254's failure rows (the owner of 0139's deletion), as 0257 does it, takes the table, its guard's function and every
-- function here but the team's door, so each definer runs as the role that owns the rows. The step refuses to apply where that owner
-- could not read the work items, reference the runs or run 0207's roots: a server with separate roles fails here, not at the first skip.
-- n1: reviewed gives only the one new table and its five new functions the owner of 0254's failure rows and checks what that owner may use; touches no earlier object
DO $skipped_turn_rows_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'core.run_failure'::regclass;
  EXECUTE pg_catalog.format('ALTER TABLE core.run_turn_skip OWNER TO %I', v_owner);
  FOREACH v_name IN ARRAY ARRAY['core.reject_run_turn_skip_change()',
    'core.record_run_turn_skip(uuid,uuid,text,text,text,text,text,text)', 'core.skipped_turns_list_internal(integer)',
    'core.retire_run_turn_skips(integer)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  IF NOT pg_catalog.has_schema_privilege(v_owner, 'core', 'USAGE')
    OR NOT pg_catalog.has_column_privilege(v_owner, 'core.work_item', 'run_id', 'SELECT')
    OR NOT pg_catalog.has_column_privilege(v_owner, 'core.work_item', 'work_item_id', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run', 'REFERENCES')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'ledger.ai_cost_roots(uuid[])', 'EXECUTE')
    OR NOT pg_catalog.has_schema_privilege('debateai_runtime', 'core', 'USAGE')
    OR NOT pg_catalog.has_schema_privilege('debateai_billing_runtime', 'core', 'USAGE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='SKIPPED_TURN_ROWS_OWNER_UNABLE';
  END IF;
END
$skipped_turn_rows_owner$;

-- 7. Owners and grants ---------------------------------------------------------------------------------------------------------
-- The door belongs to the staff owner, as 0257's do; only the new objects get grants. The writer and the retire sweep to the
-- cross-account marker (the runner's login, the API's system login); the list to the door's owner; the door to the API's billing role;
-- the table and the guard to no login.
ALTER FUNCTION staff.read_skipped_turns(jsonb,text,integer,boolean) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON core.run_turn_skip
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION core.reject_run_turn_skip_change(), core.record_run_turn_skip(uuid,uuid,text,text,text,text,text,text),
  core.skipped_turns_list_internal(integer), core.retire_run_turn_skips(integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION staff.read_skipped_turns(jsonb,text,integer,boolean)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.record_run_turn_skip(uuid,uuid,text,text,text,text,text,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.retire_run_turn_skips(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.skipped_turns_list_internal(integer) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION staff.read_skipped_turns(jsonb,text,integer,boolean) TO debateai_billing_runtime;

-- 8. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed -----------------------------------------------------------------
DO $skipped_turn_rows_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  IF pg_catalog.to_regclass('core.run_turn_skip') IS NULL
    OR (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = 'core.run_turn_skip'::regclass)
    OR (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'core.run_turn_skip'::regclass)
      IS DISTINCT FROM (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'core.run_failure'::regclass)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'core.run_turn_skip'::regclass
      AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'core.run_turn_skip'::regclass
      AND t.tgname = 'reject_change' AND NOT t.tgisinternal AND t.tgenabled = 'O')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'core.run_turn_skip'::regclass AND k.contype = 'u'
      AND k.conname = 'run_turn_skip_once')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = 'core.reject_run_turn_skip_change()'::regprocedure AND NOT p.prosecdef
      AND p.proconfig = '{search_path=pg_catalog}'::text[] AND pg_catalog.pg_get_functiondef(p.oid) LIKE '%interval ''12 months''%') THEN
    RAISE EXCEPTION 'SKIPPED_TURN_ROWS_CONTRACT table';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
    IF pg_catalog.has_table_privilege(v_role, 'core.run_turn_skip', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'SKIPPED_TURN_ROWS_CONTRACT table privilege %', v_role;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['core.record_run_turn_skip(uuid,uuid,text,text,text,text,text,text)', 'core.skipped_turns_list_internal(integer)',
    'core.retire_run_turn_skips(integer)', 'staff.read_skipped_turns(jsonb,text,integer,boolean)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]
        AND pg_catalog.pg_get_userbyid(p.proowner) = CASE WHEN v_name LIKE 'staff.%' THEN 'debateai_staff_security_owner'
          ELSE (SELECT pg_catalog.pg_get_userbyid(c.relowner) FROM pg_catalog.pg_class AS c WHERE c.oid = 'core.run_failure'::regclass) END) THEN
      RAISE EXCEPTION 'SKIPPED_TURN_ROWS_CONTRACT definers %', v_name;
    END IF;
  END LOOP;
  -- At most one of the seven logins may call each: the marker the writer and the retire sweep, the API's billing role the door; the
  -- guard and the list are the others' own.
  FOREACH v_name IN ARRAY ARRAY['core.reject_run_turn_skip_change()', 'core.record_run_turn_skip(uuid,uuid,text,text,text,text,text,text)',
    'core.skipped_turns_list_internal(integer)', 'core.retire_run_turn_skips(integer)', 'staff.read_skipped_turns(jsonb,text,integer,boolean)'] LOOP
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (v_role = CASE v_name
          WHEN 'core.record_run_turn_skip(uuid,uuid,text,text,text,text,text,text)' THEN 'debateai_rls_all_accounts'
          WHEN 'core.retire_run_turn_skips(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'staff.read_skipped_turns(jsonb,text,integer,boolean)' THEN 'debateai_billing_runtime'
          ELSE '' END) THEN
        RAISE EXCEPTION 'SKIPPED_TURN_ROWS_CONTRACT privileges % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'core.skipped_turns_list_internal(integer)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'staff.ai_work_access_internal(jsonb,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'SKIPPED_TURN_ROWS_CONTRACT door body';
  END IF;
END
$skipped_turn_rows_contract$;
