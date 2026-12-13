-- 0266 · A private copy's material is out of date by the page's review revision, and a round's rows by when they were written
-- (migrations/lineage/README.md "A private copy's material by review revision (0266)").
--
-- Plain words. When the team reviews a public debate (a sentence corrected, a dig removed or put back, a report hidden), 0265 makes a
-- private copy's dig stop using material read before that review. 0265 compared moments: when the review step was recorded and when the
-- material was kept. Two holes remained, and this step closes both.
--   - A review step's moment is taken when it is written, not when it is committed, so a step not yet committed when the page was read
--     could still fall "before" the material. A dig's first material (0256's, kept at Start) carried no mark at all of what it was read at.
--   - Now every material, material sealed again and check keeps the page's text revision the API read BEFORE it read the page text the
--     material was built from, and a dig's material is out of date exactly when the page's newest such revision is greater. A row kept
--     with no revision (none on any server) is judged by its moment, as before.
--   - A turn a round left with no row is taken up again by the next round and keeps its first moment. The close of a dig (0265) picked
--     the round's failed steps by when the turn was taken, so such a step's failure in the next round was left out and the round could end
--     as written though a step failed. A row now belongs to the round it was written in.
--
--   held_copy.material.read_at_revision            the page's text revision read before the page text the material was built from, on
--   held_copy.fresh_material.read_at_revision      0256's first material and on 0265's material sealed again and its checks, each with a
--   held_copy.material_check.read_at_revision      CHECK (never negative); NULL only for a row kept without one.
--   held_copy.read_own_text_revision(uuid,uuid)    the API's: the page's text revision for the person's own dig of a live copy, read first.
--   held_copy.record_material(...,integer)         the API's: 0256's first material, word for word, kept with that revision; 0256's
--                                                  five-argument record_material is taken back from the billing role.
--   held_copy.dig_material_reviewed(uuid)          0265's, out of date by revision (by moment for a row with none).
--   held_copy.record_fresh_material, confirm_material  0265's, word for word, each keeping the revision it is given.
--   held_copy.close_dig(uuid)                      0265's, word for word, but a round's failed steps are its rows written since it opened.
-- Codes, ids, numbers and times only: no question, answer, path or page text is read or written in the clear here.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
--   drained         it restates four functions of 0265 (dig_material_reviewed, record_fresh_material, confirm_material, close_dig) in place,
--                   adds a column with its CHECK to 0256's held_copy.material and to 0265's held_copy.fresh_material and
--                   held_copy.material_check, and takes 0256's five-argument record_material from the billing role; 0256's and 0265's
--                   postconditions digest those objects whole, so both are declared as amended (amendsPostconditionsOf), and a release
--                   that does not know this step refuses the database (AMENDMENT_BINDING_DRIFT) and never runs beside it. The private copy
--                   is switched off (PRIVATE_COPY_OFFERED) in the release before, and every row it could write still meets the rules.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule, as 0256: no login has any right on the tables; the API's new functions answer only inside
--                   the person's own signed-in request.
--
-- Replay-safe in the repository's form: ADD COLUMN IF NOT EXISTS, DROP/ADD CONSTRAINT by name, CREATE OR REPLACE FUNCTION.

-- 1. The revision kept with each material ------------------------------------------------------------------------------------------
-- Validated: no row is kept with a revision before this step, and NULL meets the CHECK.
ALTER TABLE held_copy.material ADD COLUMN IF NOT EXISTS read_at_revision integer;
ALTER TABLE held_copy.material DROP CONSTRAINT IF EXISTS material_read_at_revision_check;
ALTER TABLE held_copy.material ADD CONSTRAINT material_read_at_revision_check CHECK (read_at_revision >= 0);
ALTER TABLE held_copy.fresh_material ADD COLUMN IF NOT EXISTS read_at_revision integer;
ALTER TABLE held_copy.fresh_material DROP CONSTRAINT IF EXISTS fresh_material_read_at_revision_check;
ALTER TABLE held_copy.fresh_material ADD CONSTRAINT fresh_material_read_at_revision_check CHECK (read_at_revision >= 0);
ALTER TABLE held_copy.material_check ADD COLUMN IF NOT EXISTS read_at_revision integer;
ALTER TABLE held_copy.material_check DROP CONSTRAINT IF EXISTS material_check_read_at_revision_check;
ALTER TABLE held_copy.material_check ADD CONSTRAINT material_check_read_at_revision_check CHECK (read_at_revision >= 0);

-- 2. Out of date by revision --------------------------------------------------------------------------------------------------------
-- 0265's dig_material_reviewed: the page's newest text revision (0265's held_copy.text_revision) is greater than the newest one the dig's
-- material was read at (its first material, one sealed again, or a check that found the page saying the same); for rows that keep no
-- revision, a review changed the page after the newest of their moments, as 0265 judged. False for a dig with no material. A helper no
-- login runs.
CREATE OR REPLACE FUNCTION held_copy.dig_material_reviewed(p_run_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE((SELECT CASE WHEN known.revision IS NOT NULL THEN held_copy.text_revision(copy.publication_ref) > known.revision
      ELSE held_copy.material_reviewed(copy.publication_ref, known.at) END
    FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
    CROSS JOIN LATERAL (SELECT pg_catalog.max(sealed.at) AS at, pg_catalog.max(sealed.revision) AS revision FROM (
        SELECT material.recorded_at AS at, material.read_at_revision AS revision FROM held_copy.material AS material WHERE material.run_id = dig.dig_run_id
        UNION ALL SELECT fresh.recorded_at, fresh.read_at_revision FROM held_copy.fresh_material AS fresh WHERE fresh.run_id = dig.dig_run_id
        UNION ALL SELECT checked.checked_at, checked.read_at_revision FROM held_copy.material_check AS checked WHERE checked.run_id = dig.dig_run_id) AS sealed) AS known
    WHERE dig.dig_run_id = p_run_id AND known.at IS NOT NULL), false)
$$;

-- 3. The first material, with the revision it was read at ---------------------------------------------------------------------------
-- The API's, on the billing role, inside the person's own signed-in request: the page's text revision for the person's own dig of a live
-- copy, read before the page text a material is built from (Start's first material, and material never kept); null when the run is no
-- dig of a live copy of theirs.
CREATE OR REPLACE FUNCTION held_copy.read_own_text_revision(p_owner_ref uuid, p_run_id uuid) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  RETURN (SELECT held_copy.text_revision(copy.publication_ref) FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
    WHERE dig.dig_run_id = p_run_id AND dig.owner_ref = p_owner_ref AND copy.deleted_at IS NULL);
END;
$$;

-- 0256's record_material, word for word, with the page's text revision p_read_at_revision (read_own_text_revision, asked before the page)
-- kept with the material, so a review step that lands after that read makes it out of date at once.
CREATE OR REPLACE FUNCTION held_copy.record_material(p_owner_ref uuid, p_material_id uuid, p_run_id uuid, p_content jsonb, p_attestation bytea,
  p_read_at_revision integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
BEGIN
  IF p_owner_ref IS NULL OR p_material_id IS NULL OR p_run_id IS NULL OR p_content IS NULL OR p_attestation IS NULL OR p_read_at_revision IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id AND dig.owner_ref = p_owner_ref;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_dig.copy_id::text, 0));
  SELECT dig.* INTO v_dig FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
  WHERE dig.dig_run_id = p_run_id AND dig.owner_ref = p_owner_ref AND copy.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  IF identity.web_evidence_run_owner(p_run_id) IS DISTINCT FROM p_owner_ref THEN RETURN 'NOT_LIVE'; END IF;
  IF held_copy.page_state((SELECT copy.publication_ref FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id)) = 'TAKEN_DOWN' THEN RETURN 'TAKEN_DOWN'; END IF;
  IF EXISTS (SELECT 1 FROM held_copy.material AS material WHERE material.material_id = p_material_id OR material.run_id = p_run_id) THEN
    RETURN 'ALREADY';
  END IF;
  INSERT INTO held_copy.material (material_id, run_id, copy_id, owner_ref, content_ciphertext, content_attestation, read_at_revision)
  VALUES (p_material_id, p_run_id, v_dig.copy_id, p_owner_ref, p_content, p_attestation, p_read_at_revision);
  RETURN 'RECORDED';
END;
$$;

-- 4. Material sealed again, and its checks, with their revision ------------------------------------------------------------------------
-- 0265's record_fresh_material, word for word, keeping p_read_at_revision with the row.
CREATE OR REPLACE FUNCTION held_copy.record_fresh_material(p_owner_ref uuid, p_material_id uuid, p_run_id uuid, p_content jsonb, p_attestation bytea,
  p_read_at_revision integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
  v_page uuid;
  v_state text;
BEGIN
  IF p_owner_ref IS NULL OR p_material_id IS NULL OR p_run_id IS NULL OR p_content IS NULL OR p_attestation IS NULL OR p_read_at_revision IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id AND dig.owner_ref = p_owner_ref;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_dig.copy_id::text, 0));
  SELECT copy.publication_ref INTO v_page FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id AND copy.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  IF identity.web_evidence_run_owner(p_run_id) IS DISTINCT FROM p_owner_ref THEN RETURN 'NOT_LIVE'; END IF;
  -- A review step that can change text came after the page was read: the material may miss it.
  IF held_copy.text_revision(v_page) > p_read_at_revision THEN RETURN 'READ_AGAIN'; END IF;
  v_state := held_copy.page_state(v_page);
  IF v_state = 'TAKEN_DOWN' THEN RETURN 'TAKEN_DOWN'; END IF;
  IF v_state = 'UNDER_REVIEW' THEN RETURN 'HIDDEN'; END IF;
  IF EXISTS (SELECT 1 FROM held_copy.fresh_material AS fresh WHERE fresh.material_id = p_material_id)
    OR EXISTS (SELECT 1 FROM held_copy.material AS material WHERE material.material_id = p_material_id) THEN
    RETURN 'ALREADY';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM held_copy.material AS material WHERE material.run_id = p_run_id) THEN RETURN 'NO_MATERIAL'; END IF;
  IF NOT held_copy.dig_material_reviewed(p_run_id) THEN RETURN 'NOT_REVIEWED'; END IF;
  INSERT INTO held_copy.fresh_material (material_id, run_id, copy_id, owner_ref, content_ciphertext, content_attestation, read_at_revision)
  VALUES (p_material_id, p_run_id, v_dig.copy_id, p_owner_ref, p_content, p_attestation, p_read_at_revision);
  RETURN 'RECORDED';
END;
$$;

-- 0265's confirm_material, word for word, keeping p_read_at_revision with the check.
CREATE OR REPLACE FUNCTION held_copy.confirm_material(p_owner_ref uuid, p_run_id uuid, p_material_id uuid, p_read_at_revision integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig held_copy.dig%ROWTYPE;
  v_page uuid;
  v_state text;
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL OR p_material_id IS NULL OR p_read_at_revision IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id AND dig.owner_ref = p_owner_ref;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_dig.copy_id::text, 0));
  SELECT copy.publication_ref INTO v_page FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id AND copy.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  v_state := held_copy.page_state(v_page);
  IF v_state = 'TAKEN_DOWN' THEN RETURN 'TAKEN_DOWN'; END IF;
  IF v_state = 'UNDER_REVIEW' THEN RETURN 'HIDDEN'; END IF;
  IF held_copy.text_revision(v_page) > p_read_at_revision THEN RETURN 'READ_AGAIN'; END IF;
  IF (SELECT sealed.material_id FROM (
        SELECT material.material_id, material.recorded_at, false AS fresh FROM held_copy.material AS material WHERE material.run_id = p_run_id
        UNION ALL SELECT fresh.material_id, fresh.recorded_at, true FROM held_copy.fresh_material AS fresh WHERE fresh.run_id = p_run_id) AS sealed
      ORDER BY sealed.recorded_at DESC, sealed.fresh DESC LIMIT 1) IS DISTINCT FROM p_material_id THEN
    RETURN 'NOT_NEWEST';
  END IF;
  IF NOT held_copy.dig_material_reviewed(p_run_id) THEN RETURN 'NOT_REVIEWED'; END IF;
  INSERT INTO held_copy.material_check (run_id, copy_id, owner_ref, material_id, read_at_revision)
  VALUES (p_run_id, v_dig.copy_id, p_owner_ref, p_material_id, p_read_at_revision);
  RETURN 'CONFIRMED';
END;
$$;

-- 5. A row belongs to the round it was written in -------------------------------------------------------------------------------------
-- 0265's close_dig, word for word, but the round's failed steps are its rows written since the round opened (a turn left with no row is
-- taken up again by the next round and keeps its first moment), and a later row of the same step counts by when it was written too.
CREATE OR REPLACE FUNCTION held_copy.close_dig(p_run_id uuid) RETURNS TABLE (outcome text, failure_code text, ended text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_dig held_copy.dig%ROWTYPE;
  v_copy held_copy.copy%ROWTYPE;
  v_state text;
  v_code text;
  v_round smallint;
  v_since timestamptz;
  v_turn held_copy.turn%ROWTYPE;
  v_front record;
  v_wrote boolean := false;
  v_end text;
  v_end_code text;
  v_stuck text;
  v_answer text;
BEGIN
  IF p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID'; END IF;
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_A_DIG'::text, NULL::text, NULL::text; RETURN; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('held_copy:copy:' || v_dig.copy_id::text, 0));
  SELECT * INTO v_dig FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_run_id;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_A_DIG'::text, NULL::text, NULL::text; RETURN; END IF;
  SELECT * INTO v_copy FROM held_copy.copy AS copy WHERE copy.copy_id = v_dig.copy_id;
  IF v_copy.deleted_at IS NOT NULL THEN RETURN QUERY SELECT 'DELETED'::text, NULL::text, NULL::text; RETURN; END IF;
  v_state := held_copy.page_state(v_copy.publication_ref);
  IF v_state = 'UNDER_REVIEW' THEN RETURN QUERY SELECT 'HIDDEN'::text, NULL::text, NULL::text; RETURN; END IF;
  IF v_state = 'TAKEN_DOWN' THEN
    v_code := 'HELD_COPY_PAGE_CLOSED';
  ELSIF held_copy.dig_material_reviewed(p_run_id) THEN
    v_code := 'HELD_COPY_PAGE_REVIEWED';
  ELSE
    RETURN QUERY SELECT 'OPEN'::text, NULL::text, NULL::text; RETURN;
  END IF;
  SELECT COALESCE(pg_catalog.max(reopen.round), 0)::smallint INTO v_round FROM held_copy.reopen AS reopen WHERE reopen.run_id = p_run_id;
  v_since := COALESCE((SELECT reopen.reopened_at FROM held_copy.reopen AS reopen WHERE reopen.run_id = p_run_id AND reopen.round = v_round),
    '-infinity'::timestamptz);
  FOR v_turn IN SELECT * FROM held_copy.turn AS turn WHERE turn.run_id = p_run_id
      AND NOT EXISTS (SELECT 1 FROM held_copy.line_update AS written WHERE written.update_id = turn.update_id)
      ORDER BY turn.taken_at, turn.update_id LOOP
    SELECT * INTO v_front FROM held_copy.line_front(v_turn.copy_id, v_turn.parent_run_id, v_turn.position_ref, v_turn.taken_at);
    INSERT INTO held_copy.line_update (update_id, run_id, copy_id, owner_ref, parent_run_id, position_ref, based_on_kind, based_on_id, outcome,
      failure_code, changed, fate_before, fate_after, writer_lineage, checker_lineage, rounds, artifact_refs, content_ciphertext, content_attestation)
    VALUES (v_turn.update_id, v_turn.run_id, v_turn.copy_id, v_turn.owner_ref, v_turn.parent_run_id, v_turn.position_ref, v_front.base_kind,
      v_front.base_id, 'FAILED', v_code, NULL,
      COALESCE((SELECT base.fate_after FROM held_copy.line_update AS base WHERE base.update_id = v_front.base_id), 'SET_ASIDE'),
      NULL, NULL, NULL, 0, '[]'::jsonb, NULL, NULL);
    v_wrote := true;
  END LOOP;
  SELECT round_end.outcome, round_end.failure_code INTO v_end, v_end_code FROM held_copy.dig_end AS round_end
  WHERE round_end.run_id = p_run_id AND round_end.round = v_round;
  IF NOT FOUND THEN
    -- A step of this round that failed and was not written later at the same step: the dig's own failure first, the page's after. A row
    -- belongs to the round it was written in (a turn left with no row is taken up again by the next round, keeping its first moment).
    SELECT written.failure_code INTO v_stuck FROM held_copy.turn AS turn JOIN held_copy.line_update AS written ON written.update_id = turn.update_id
    WHERE turn.run_id = p_run_id AND written.recorded_at >= v_since AND written.outcome = 'FAILED'
      AND NOT EXISTS (SELECT 1 FROM held_copy.turn AS later JOIN held_copy.line_update AS done ON done.update_id = later.update_id
        WHERE later.run_id = p_run_id AND later.climb_step = turn.climb_step AND done.recorded_at >= written.recorded_at
          AND done.outcome IN ('READY','READY_WITH_RESERVATION'))
    ORDER BY (written.failure_code IN ('HELD_COPY_PAGE_CLOSED','HELD_COPY_PAGE_REVIEWED')), written.recorded_at LIMIT 1;
    SELECT failed.failure_code INTO v_answer FROM held_copy.answer AS failed WHERE failed.run_id = p_run_id AND failed.outcome = 'FAILED'
      AND NOT EXISTS (SELECT 1 FROM held_copy.answer AS done WHERE done.run_id = p_run_id AND done.outcome IN ('READY','READY_WITH_RESERVATION'))
    ORDER BY failed.answer_seq DESC LIMIT 1;
    IF NOT EXISTS (SELECT 1 FROM held_copy.turn AS turn JOIN held_copy.line_update AS written ON written.update_id = turn.update_id
        WHERE turn.run_id = p_run_id AND turn.kind = 'DIG' AND written.outcome IN ('READY','READY_WITH_RESERVATION')) THEN
      v_end := 'UNWRITTEN';
      v_end_code := COALESCE(v_stuck, v_code);
    ELSIF v_stuck IS NOT NULL THEN
      v_end := 'PARTLY';
      v_end_code := v_stuck;
    ELSIF v_answer IS NOT NULL THEN
      v_end := 'PARTLY';
      v_end_code := v_answer;
    -- The page stopped the dig: WRITTEN only when its work is shown to be whole (its main answer is on the copy, or its newest written
    -- row changed nothing, so nothing above it is owed); else the steps above are owed, PARTLY with the page's code, re-openable.
    ELSIF NOT EXISTS (SELECT 1 FROM held_copy.answer AS done WHERE done.run_id = p_run_id AND done.outcome IN ('READY','READY_WITH_RESERVATION'))
      AND COALESCE((SELECT written.changed FROM held_copy.turn AS turn JOIN held_copy.line_update AS written ON written.update_id = turn.update_id
        WHERE turn.run_id = p_run_id AND written.outcome IN ('READY','READY_WITH_RESERVATION')
        ORDER BY turn.climb_step DESC, turn.taken_at DESC LIMIT 1), true) THEN
      v_end := 'PARTLY';
      v_end_code := v_code;
    ELSE
      v_end := 'WRITTEN';
      v_end_code := NULL;
    END IF;
    INSERT INTO held_copy.dig_end (run_id, round, copy_id, owner_ref, outcome, failure_code)
    VALUES (p_run_id, v_round, v_dig.copy_id, v_dig.owner_ref, v_end, v_end_code);
    v_wrote := true;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM held_copy.finished AS done WHERE done.run_id = p_run_id) THEN
    INSERT INTO held_copy.finished (run_id, copy_id, owner_ref) VALUES (p_run_id, v_dig.copy_id, v_dig.owner_ref);
    v_wrote := true;
  END IF;
  DELETE FROM held_copy.trouble AS trouble WHERE trouble.run_id = p_run_id AND trouble.round = v_round;
  RETURN QUERY SELECT CASE WHEN v_wrote THEN 'CLOSED' ELSE 'ALREADY' END, COALESCE(v_end_code, CASE WHEN v_end = 'WRITTEN' THEN NULL ELSE v_code END), v_end;
END;
$$;

-- 6. One owner, then the grants ---------------------------------------------------------------------------------------------------
-- The new functions are the owner's of 0256's objects (the owner of 0137's contributions). The restated functions keep their owners,
-- definer flags, paths and grants (CREATE OR REPLACE keeps them).
-- n1: reviewed gives only this step's two new held_copy functions the owner of 0256's objects; the restated functions keep their owners
DO $private_copy_review_revision_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'held_copy.copy'::regclass;
  FOREACH v_name IN ARRAY ARRAY['held_copy.read_own_text_revision(uuid,uuid)', 'held_copy.record_material(uuid,uuid,uuid,jsonb,bytea,integer)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
END
$private_copy_review_revision_owner$;

-- Grants. The API's two new doors are the billing role's, asked on the request login and answering only inside the person's own
-- signed-in request. 0256's five-argument record_material is taken back from the billing role: the API keeps a first material only with
-- its revision.
REVOKE ALL ON FUNCTION held_copy.read_own_text_revision(uuid,uuid), held_copy.record_material(uuid,uuid,uuid,jsonb,bytea,integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION held_copy.read_own_text_revision(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.record_material(uuid,uuid,uuid,jsonb,bytea,integer) TO debateai_billing_runtime;
REVOKE EXECUTE ON FUNCTION held_copy.record_material(uuid,uuid,uuid,jsonb,bytea) FROM debateai_billing_runtime;

-- 7. What this step promises, checked when it applies ------------------------------------------------------------------------------
-- held_copy now holds 16 tables and 65 functions (0265's 63 and these 2). The new functions share 0256's owner, are definers with the
-- pinned path, and only the billing role may run them; no login may run 0256's five-argument record_material any more; the restated
-- functions keep their owners, grants, definer flags and paths; the three columns carry their validated CHECKs.
DO $private_copy_review_revision_contract$
DECLARE
  v_owner oid := (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'held_copy.copy'::regclass);
  v_api text[] := ARRAY['held_copy.read_own_text_revision(uuid,uuid)', 'held_copy.record_material(uuid,uuid,uuid,jsonb,bytea,integer)',
    'held_copy.record_fresh_material(uuid,uuid,uuid,jsonb,bytea,integer)', 'held_copy.confirm_material(uuid,uuid,uuid,integer)'];
  v_runner text[] := ARRAY['held_copy.close_dig(uuid)'];
  v_helpers text[] := ARRAY['held_copy.dig_material_reviewed(uuid)'];
  v_signature text;
  v_role text;
BEGIN
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c WHERE c.relnamespace = pg_catalog.to_regnamespace('held_copy') AND c.relkind = 'r') <> 16
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p WHERE p.pronamespace = pg_catalog.to_regnamespace('held_copy')) <> 65
    OR EXISTS (SELECT 1 FROM unnest(ARRAY['held_copy.material', 'held_copy.fresh_material', 'held_copy.material_check']) AS relation
      WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = pg_catalog.to_regclass(relation)
        AND k.conname = pg_catalog.split_part(relation, '.', 2) || '_read_at_revision_check' AND k.convalidated))
    OR has_function_privilege('debateai_billing_runtime', 'held_copy.record_material(uuid,uuid,uuid,jsonb,bytea)', 'EXECUTE')
    OR has_function_privilege('debateai_rls_all_accounts', 'held_copy.record_material(uuid,uuid,uuid,jsonb,bytea)', 'EXECUTE')
    OR has_function_privilege('public', 'held_copy.record_material(uuid,uuid,uuid,jsonb,bytea)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_REVIEW_REVISION_0266_DRIFT';
  END IF;
  FOREACH v_signature IN ARRAY v_api || v_runner || v_helpers LOOP
    IF pg_catalog.to_regprocedure(v_signature) IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS procedure
        WHERE procedure.oid = pg_catalog.to_regprocedure(v_signature) AND procedure.proowner = v_owner AND procedure.prosecdef
          AND procedure.proconfig = ARRAY['search_path=pg_catalog, pg_temp']) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_REVIEW_REVISION_0266_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime', 'debateai_replay',
      'debateai_staff_security_owner', 'debateai_data_export_worker'] LOOP
      IF has_function_privilege(v_role, v_signature, 'EXECUTE') THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_REVIEW_REVISION_0266_DRIFT'; END IF;
    END LOOP;
    IF has_function_privilege('debateai_billing_runtime', v_signature, 'EXECUTE') IS DISTINCT FROM (v_signature = ANY(v_api))
      OR has_function_privilege('debateai_rls_all_accounts', v_signature, 'EXECUTE') IS DISTINCT FROM (v_signature = ANY(v_runner)) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_REVIEW_REVISION_0266_DRIFT';
    END IF;
  END LOOP;
END $private_copy_review_revision_contract$;
