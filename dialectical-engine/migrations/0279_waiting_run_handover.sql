-- 0279 · A waiting debate or dig starts in the new release on the same run (migrations/lineage/README.md "A waiting debate or dig
-- starts in the new release on the same run (0279)").
--
-- Plain words. Ion's dig waits in line. The site is uploaded meanwhile: a new release takes over and the old one goes. Until this step
-- the new release could start the dig only as a NEW run (0123's re-admission), and nothing of what makes a run a dig is copied to a new
-- run: not its link to the debate it was dug from (0131), not its place in the investigation (0133), not its picks (0135), not its place
-- on a public debate (0137) and its copy of that page (0147), not its place on a private copy (0256), nor the small charges made before
-- it started (0165) and the figure it was asked with (0243). From this step the new release starts the SAME run: the run moves to the new
-- release exactly as a paused debate does when its person presses Continue (0143's identity.run_handover, one row), in the transaction
-- that starts it, together with its start in line, its hold and its first job. Nothing is copied, because nothing changes hands.
--   identity.record_run_handover            one hop of 0143's record, with 0143's own two checks (the release is the current one, and it
--                                           has passed the settings version). No role may call it: a definer that has found its own
--                                           reason why the run may move calls it, inside the transaction that acts on the move.
--   identity.start_waiting_run_in_release   the start of a waiting run in the current release: the hop and 0083's core.run_wait_start row,
--                                           both or neither. So a run that still waits was never moved: when an upload is undone before
--                                           the start, the release before finds the run exactly as it left it.
--   identity.read_waiting_dig               what became of a waiting dig's place while it waited: whether the public debate it was
--                                           pressed on is still there, or the person's private copy of it.
-- Codes and ids only: nothing a person or a model wrote.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          three new functions, which the release before never calls; no table, column, index, trigger, earlier function or
--                   grant of an earlier object changes. The rows it writes are 0143's and 0083's own, in the shapes the release before
--                   already reads (its lists, its claims and its Continue read identity.run_release_now).
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION of names no earlier migration defines.

-- 1. One hop -------------------------------------------------------------------------------------------------------------------------
-- MOVED; ALREADY (the run is this release's on this version: no row); VERSION_FIXED (it is this release's on another version: 0143 records
-- a move between releases only); NOT_CURRENT (a switch is under way); VERSION_NOT_PASSED; NOT_FOUND. Under 0143's own lock of the run, so
-- it and a Continue never number the same hop. It decides nothing about the run's state: its caller does, before it.
CREATE OR REPLACE FUNCTION identity.record_run_handover(p_run_id uuid, p_to_release_key text, p_to_register_version bigint) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_release text;
  v_version bigint;
  v_current text;
  v_hop integer;
BEGIN
  IF p_run_id IS NULL OR p_to_release_key IS NULL OR p_to_register_version IS NULL
    OR p_to_release_key !~ '^r[1-9][0-9]*-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_HANDOVER_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || p_run_id::text, 0));
  v_release := identity.run_release_now(p_run_id);
  v_version := identity.run_settings_version_now(p_run_id);
  IF v_release IS NULL OR v_version IS NULL THEN RETURN 'NOT_FOUND'; END IF;
  SELECT current_release.release_key INTO v_current FROM core.read_current_release() AS current_release;
  IF v_current IS DISTINCT FROM p_to_release_key THEN RETURN 'NOT_CURRENT'; END IF;
  IF NOT COALESCE(register.settings_version_passed(p_to_release_key, p_to_register_version), false) THEN RETURN 'VERSION_NOT_PASSED'; END IF;
  IF v_release = p_to_release_key THEN
    RETURN CASE WHEN v_version = p_to_register_version THEN 'ALREADY' ELSE 'VERSION_FIXED' END;
  END IF;
  SELECT COALESCE(max(moved.hop), 0) + 1 INTO v_hop FROM identity.run_handover AS moved WHERE moved.run_id = p_run_id;
  INSERT INTO identity.run_handover (run_id, hop, from_release_key, from_register_version, to_release_key, to_register_version)
  VALUES (p_run_id, v_hop, v_release, v_version, p_to_release_key, p_to_register_version);
  RETURN 'MOVED';
END;
$$;

-- 2. The start of a waiting run in the current release -------------------------------------------------------------------------------
-- STARTED, or nothing written: NOT_WAITING (started, ended, erased, superseded or its account no longer active meanwhile: core.run_waiting_v
-- reads each), NOT_CURRENT, VERSION_NOT_PASSED, VERSION_FIXED (§1). The run's own row in line is locked first, so of two processes that
-- start it at once the second reads NOT_WAITING, and 0123's re-admission of it waits and is refused. The caller queues the run's first job
-- and places its hold in this same transaction. A cross-account login's, or the run's owner's inside their own request (0171's rule).
CREATE OR REPLACE FUNCTION identity.start_waiting_run_in_release(p_run_id uuid, p_started_at timestamptz, p_to_release_key text,
  p_to_register_version bigint) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_owner uuid;
  v_moved text;
BEGIN
  IF p_run_id IS NULL OR p_started_at IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_HANDOVER_INVALID'; END IF;
  PERFORM 1 FROM core.run_wait AS wait WHERE wait.run_id = p_run_id FOR UPDATE;
  SELECT line.owner_ref INTO v_owner FROM core.run_waiting_v AS line WHERE line.run_id = p_run_id;
  IF NOT FOUND OR v_owner IS NULL OR NOT identity.request_owner_matches(v_owner) THEN RETURN 'NOT_WAITING'; END IF;
  v_moved := identity.record_run_handover(p_run_id, p_to_release_key, p_to_register_version);
  IF v_moved NOT IN ('MOVED', 'ALREADY') THEN RETURN v_moved; END IF;
  INSERT INTO core.run_wait_start (run_id, started_at) VALUES (p_run_id, p_started_at);
  RETURN 'STARTED';
END;
$$;

-- 3. A waiting dig's place, now ------------------------------------------------------------------------------------------------------
-- NULL: the run is no dig (0171's mark), or not the caller's to read. OPEN: it may start; so is a private dig, whose own debate takes it
-- along when it is deleted (0247), and a dig that never joined a public page. Else why it may not:
--   UNDER_REVIEW  the team hid the public debate while it waited. 0150 ended the dig's place on the page at that moment, so it stays
--                 ended when the debate is put back. A dig is taken off a page only while its debate is hidden (0150), so this answers
--                 for a waiting dig that stood on such a dig, or on a path it had added, as well.
--   NOT_PUBLIC    the public debate was deleted or taken back, or the person's private copy of it is closed for good or deleted.
--   PARENT_GONE   a dig on a private copy, which a review does not end: what it stands on is hidden by a review.
CREATE OR REPLACE FUNCTION identity.read_waiting_dig(p_run_id uuid) RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_owner uuid;
  v_place identity.public_contribution%ROWTYPE;
  v_kept jsonb;
BEGIN
  SELECT event.owner_ref INTO v_owner FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1;
  IF v_owner IS NULL OR NOT identity.request_owner_matches(v_owner)
    OR NOT identity.run_is_dig(p_run_id) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_place FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id;
  IF NOT FOUND THEN
    v_kept := held_copy.read_dig(p_run_id);
    IF v_kept IS NULL THEN RETURN 'OPEN'; END IF;
    RETURN CASE WHEN (v_kept->>'deleted')::boolean OR v_kept->>'state' = 'TAKEN_DOWN' THEN 'NOT_PUBLIC'
      WHEN v_kept->>'state' <> 'OPEN' THEN 'UNDER_REVIEW'
      WHEN (v_kept->>'hidden_by_review')::boolean THEN 'PARENT_GONE'
      ELSE 'OPEN' END;
  END IF;
  -- A hidden page is still the debate's published page (0150), so it is asked before "not public", which 0150's reader answers for both.
  IF identity.public_review_held(v_place.publication_ref) THEN RETURN 'UNDER_REVIEW'; END IF;
  IF NOT core.run_is_published(v_place.root_run_id, v_place.publication_ref) THEN RETURN 'NOT_PUBLIC'; END IF;
  -- Put back since: the dig's place ended when the debate was hidden.
  IF v_place.outcome IS NOT NULL OR identity.public_review_dig_out(p_run_id) THEN RETURN 'UNDER_REVIEW'; END IF;
  RETURN 'OPEN';
END;
$$;

-- 4. Grants --------------------------------------------------------------------------------------------------------------------------
-- The functions keep the migration's owner, as 0165's Continue does. The API's login alone may start a waiting run and read a waiting
-- dig's place; nobody may record a hop by itself.
REVOKE ALL ON FUNCTION identity.record_run_handover(uuid,text,bigint)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.start_waiting_run_in_release(uuid,timestamptz,text,bigint)
  FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.read_waiting_dig(uuid)
  FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION identity.start_waiting_run_in_release(uuid,timestamptz,text,bigint) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.read_waiting_dig(uuid) TO debateai_billing_runtime;

-- 5. What this step promises, checked when it applies: definers with a pinned path, whose owner may write 0143's and 0083's rows and read
-- what §3 reads; the hop is nobody's to call.
DO $waiting_run_handover$
DECLARE
  v_name text;
  v_role text;
  v_owner oid;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['identity.record_run_handover(uuid,text,bigint)',
    'identity.start_waiting_run_in_release(uuid,timestamptz,text,bigint)', 'identity.read_waiting_dig(uuid)'] LOOP
    SELECT p.proowner INTO v_owner FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
      AND p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog'];
    IF NOT FOUND
      OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.run_handover', 'SELECT,INSERT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_wait_start', 'INSERT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_wait', 'UPDATE')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_waiting_v', 'SELECT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_contribution', 'SELECT')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'held_copy.read_dig(uuid)', 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_RUN_HANDOVER_0279_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE')
        <> (v_role = 'debateai_billing_runtime' AND v_name <> 'identity.record_run_handover(uuid,text,bigint)') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_RUN_HANDOVER_0279_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
END
$waiting_run_handover$;
