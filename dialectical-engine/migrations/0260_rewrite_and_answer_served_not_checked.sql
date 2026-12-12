-- 0260 · A dig's rewrite and a report's answer served not checked (migrations/lineage/README.md "A dig's rewrite and a report's answer
-- served not checked (0260)").
--
-- Plain words. A report's story, written and paid for, is served when the second AI that checks it could never be asked (our own
-- 100,000-token line refused the checker's call before anything was sent), its mark kept in 0259's tables. A dig's rewritten answer of a path and a
-- report's own answer are checked the same way, but their rows could not be stored without a checker: 0134's identity.path_rewrite and
-- 0136's identity.investigation_report require every written row to name the checker that passed it, and so does 0138's
-- identity.path_update, where a dig on a public debate writes its own rewrite (step 0 of its line). This step loosens exactly those three
-- rules: a written row may name no checker when, and only when, the row itself is marked not checked, and a marked row may never name a
-- checker. Everything else in the three rules stays as it was. A report on a public debate (0147's identity.public_report) never
-- required a checker; it gets the same mark, which also may never stand beside a checker. On a public debate the publication check still
-- runs on what would go public, marked or not, and a marked dig never takes 0250's nothing-new shortcut (0255's record_verdict, restated
-- here): a refused or unsettled check keeps it off the page, as before; only the second AI's check of the text is what the mark says did
-- not happen.
--   identity.path_rewrite.not_checked                       the code that kept the rewrite's checker from ever being asked, or NULL.
--   identity.investigation_report.answer_not_checked        the same for a private report's answer.
--   identity.public_report.answer_not_checked               the same for the answer of a report on a public debate.
--   identity.path_update.not_checked                        the same for a public dig's own rewrite (never a climb's row).
--   path_rewrite_outcome_shape, investigation_report_shape, 0134's, 0136's and 0138's rules, with "names its checker" read as "names its
--   path_update_outcome_shape                               checker, or is marked not checked, never both"; a mark only on a row kept
--                                                           with a reservation (READY_WITH_RESERVATION), as the write-and-check loop
--                                                           serves it.
--   identity.record_investigation_report_with_checks       0169's writer of a private report, word for word, with the answer's mark on
--                                                           the row and 0259's story mark in the same transaction.
--   identity.record_public_report_with_checks              the same over 0169's writer of a public report.
--   identity.record_path_rewrite_with_check,               0169's two writers of a dig's rewrite and 0197's writer of a later attempt,
--   identity.record_path_rewrite_in_line_with_check,       word for word, with the mark on the row.
--   identity.record_path_rewrite_attempt_with_check
--   identity.record_public_path_update_with_check          0169's writer of a public dig's line, word for word, with the mark on the row,
--                                                           only on the dig's own turn (PUBLIC_DIG).
--   identity.path_rewrite_entry_json                       0197's shape of a turn and its row, restated in place with `not_checked`
--                                                           (whether the row is marked), so a dig's page and its map say so.
--   identity.read_report_checks(uuid,uuid)                 for one owner and one of their debates (0136's owner rule): each report of
--                                                           its investigation whose story or answer was served not checked.
--   identity.read_public_debate_report_outcomes_v3(uuid)   0206's reader of the reports one public page shows, with the outcome and
--                                                           whether each story and each answer was served not checked.
--   dig_check.record_verdict                               0255's, word for word, but a dig whose own rewrite carries the mark never
--                                                           takes NOTHING_NEW (allowed with no AI reading it): the one check must run.
-- Codes and booleans only: no question, answer, story or page text is read or written here.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
-- n1: keeps-verifier
--   drained         it swaps 0134's CHECK on identity.path_rewrite, 0136's on identity.investigation_report and 0138's on
--                   identity.path_update for looser ones, adds a column with its CHECK to those three tables and to 0147's
--                   identity.public_report, and restates 0197's shape of a rewrite and 0255's record_verdict in place; the postconditions of
--                   the steps that digest them change (amendsPostconditionsOf), so a release that does not know this step refuses the database
--                   (AMENDMENT_BINDING_DRIFT) and never runs beside it. The release before writes no mark, and every row it wrote or could
--                   write still satisfies the three rules. It comes after 0259, which stays additive.
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    unchanged: the four tables are ones no request role can SELECT; the readers ask 0136's owner rule or read a public page.
--
-- Replay-safe in the repository's form: ADD COLUMN IF NOT EXISTS, DROP/ADD CONSTRAINT by name, CREATE OR REPLACE FUNCTION.

-- 1. The marks on the rows --------------------------------------------------------------------------------------------------------
ALTER TABLE identity.path_rewrite ADD COLUMN IF NOT EXISTS not_checked text NULL;
ALTER TABLE identity.path_rewrite DROP CONSTRAINT IF EXISTS path_rewrite_not_checked_check;
ALTER TABLE identity.path_rewrite ADD CONSTRAINT path_rewrite_not_checked_check CHECK (not_checked IS NULL OR not_checked ~ '^[A-Z][A-Z0-9_]{0,95}$');
ALTER TABLE identity.investigation_report ADD COLUMN IF NOT EXISTS answer_not_checked text NULL;
ALTER TABLE identity.investigation_report DROP CONSTRAINT IF EXISTS investigation_report_answer_not_checked_check;
ALTER TABLE identity.investigation_report ADD CONSTRAINT investigation_report_answer_not_checked_check
  CHECK (answer_not_checked IS NULL OR answer_not_checked ~ '^[A-Z][A-Z0-9_]{0,95}$');
-- A public report never had to name its checker; a marked one may not, and is kept with a reservation.
ALTER TABLE identity.public_report ADD COLUMN IF NOT EXISTS answer_not_checked text NULL;
ALTER TABLE identity.public_report DROP CONSTRAINT IF EXISTS public_report_answer_not_checked_check;
-- Its outcome is NULL while the row is still being written, so the rule asks IS NOT DISTINCT FROM: a NULL outcome never carries a mark.
ALTER TABLE identity.public_report ADD CONSTRAINT public_report_answer_not_checked_check CHECK (answer_not_checked IS NULL
  OR (answer_not_checked ~ '^[A-Z][A-Z0-9_]{0,95}$' AND outcome IS NOT DISTINCT FROM 'READY_WITH_RESERVATION' AND checker_lineage IS NULL));

-- A public dig's own rewrite: the same mark on 0138's row.
ALTER TABLE identity.path_update ADD COLUMN IF NOT EXISTS not_checked text NULL;
ALTER TABLE identity.path_update DROP CONSTRAINT IF EXISTS path_update_not_checked_check;
ALTER TABLE identity.path_update ADD CONSTRAINT path_update_not_checked_check CHECK (not_checked IS NULL OR not_checked ~ '^[A-Z][A-Z0-9_]{0,95}$');

-- 2. The three rules, loosened by the mark alone ---------------------------------------------------------------------------------------
-- 0134's rule, same name, every clause as it was but the checker's: a written row names its checker or is marked, never both, and only a
-- row kept with a reservation is marked. Validated: every stored row names its checker and none is marked.
ALTER TABLE identity.path_rewrite DROP CONSTRAINT IF EXISTS path_rewrite_outcome_shape;
ALTER TABLE identity.path_rewrite ADD CONSTRAINT path_rewrite_outcome_shape CHECK (
  (outcome = 'FAILED') = (failure_code IS NOT NULL)
  AND (outcome = 'FAILED') = (fate_after IS NULL)
  AND (outcome = 'FAILED') = (content_ciphertext IS NULL)
  AND (verdict_outcome IS NULL) = (verdict_scope IS NULL)
  AND (outcome <> 'FAILED' OR verdict_outcome IS NULL)
  AND (outcome = 'FAILED' OR (rounds >= 1 AND writer_lineage IS NOT NULL AND (checker_lineage IS NULL) = (not_checked IS NOT NULL)))
  AND (not_checked IS NULL OR outcome = 'READY_WITH_RESERVATION'));
-- 0136's rule, the same way for a report's answer.
ALTER TABLE identity.investigation_report DROP CONSTRAINT IF EXISTS investigation_report_shape;
ALTER TABLE identity.investigation_report ADD CONSTRAINT investigation_report_shape CHECK (
  (outcome = 'FAILED') = (content_ciphertext IS NULL)
  AND (outcome = 'FAILED') = (failure_code IS NOT NULL)
  AND (outcome <> 'FAILED' OR story_outcome IS NULL)
  AND (outcome = 'FAILED' OR (answer_rounds >= 1 AND writer_lineage IS NOT NULL AND (checker_lineage IS NULL) = (answer_not_checked IS NOT NULL)))
  AND (answer_not_checked IS NULL OR outcome = 'READY_WITH_RESERVATION')
  AND (covered_rewrite_id IS NULL) = (covered_rewrite_recorded_at IS NULL));
-- 0138's rule, the same way for a public dig's own rewrite (its outcome is never NULL).
ALTER TABLE identity.path_update DROP CONSTRAINT IF EXISTS path_update_outcome_shape;
ALTER TABLE identity.path_update ADD CONSTRAINT path_update_outcome_shape CHECK (
  (outcome = 'FAILED') = (failure_code IS NOT NULL)
  AND (outcome = 'FAILED') = (fate_after IS NULL)
  AND (outcome = 'FAILED') = (content_ciphertext IS NULL)
  AND (outcome = 'FAILED') = (changed IS NULL)
  AND (outcome = 'FAILED' OR (rounds >= 1 AND writer_lineage IS NOT NULL AND (checker_lineage IS NULL) = (not_checked IS NOT NULL)))
  AND (not_checked IS NULL OR outcome = 'READY_WITH_RESERVATION'));

-- 3. The runner's writers (the cross-account marker) ----------------------------------------------------------------------------------
-- 0169's writer of a private report, word for word, with two more values: 0259's story mark (kept in 0259's table when the row is RECORDED)
-- and the answer's mark (on the row). A mark the rules refuse is refused before anything is written, 22023 INVESTIGATION_REPORT_RECORD_INVALID.
CREATE OR REPLACE FUNCTION identity.record_investigation_report_with_checks(p_investigation_id uuid, p_report_version integer,
  p_report_id uuid, p_outcome text, p_story_outcome text, p_failure_code text, p_covered_rewrite_id uuid,
  p_covered_rewrite_recorded_at timestamptz, p_dossier_fingerprint text, p_ladder_step smallint, p_left_out integer,
  p_answer_rounds smallint, p_story_rounds smallint, p_writer_lineage jsonb, p_checker_lineage jsonb, p_artifact_refs jsonb,
  p_spent_micros bigint, p_content jsonb, p_attestation bytea, p_settings_version bigint, p_story_not_checked text,
  p_answer_not_checked text) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_closing identity.investigation_closing%ROWTYPE;
  v_root uuid;
  v_owner uuid;
  v_recorded text;
BEGIN
  IF p_investigation_id IS NULL OR p_report_version IS NULL OR p_report_version NOT BETWEEN 1 AND 1000 OR p_report_id IS NULL
    OR p_outcome IS NULL OR p_outcome NOT IN ('READY','READY_WITH_RESERVATION','FAILED')
    OR (p_story_outcome IS NOT NULL AND p_story_outcome NOT IN ('READY','READY_WITH_RESERVATION','FAILED'))
    OR p_dossier_fingerprint IS NULL OR p_ladder_step IS NULL OR p_left_out IS NULL OR p_answer_rounds IS NULL
    OR p_story_rounds IS NULL OR p_spent_micros IS NULL
    OR p_artifact_refs IS NULL OR pg_catalog.jsonb_typeof(p_artifact_refs) <> 'array'
    OR (p_content IS NULL) <> (p_attestation IS NULL)
    OR (p_story_not_checked IS NOT NULL AND (p_story_not_checked !~ '^[A-Z][A-Z0-9_]{0,95}$' OR p_outcome = 'FAILED'
      OR p_story_outcome IS DISTINCT FROM 'READY_WITH_RESERVATION'))
    OR (p_answer_not_checked IS NOT NULL AND (p_answer_not_checked !~ '^[A-Z][A-Z0-9_]{0,95}$' OR p_outcome IS DISTINCT FROM 'READY_WITH_RESERVATION'
      OR p_checker_lineage IS NOT NULL)) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='INVESTIGATION_REPORT_RECORD_INVALID';
  END IF;
  SELECT * INTO v_closing FROM identity.investigation_closing AS closing
  WHERE closing.investigation_id = p_investigation_id AND closing.report_version = p_report_version FOR UPDATE;
  IF NOT FOUND THEN RETURN 'NO_CLOSING'; END IF;
  IF v_closing.report_ref IS NOT NULL OR EXISTS (SELECT 1 FROM identity.investigation_report AS report
      WHERE report.investigation_id = p_investigation_id AND report.report_version = p_report_version) THEN
    RETURN 'ALREADY';
  END IF;
  IF v_closing.reopened_at IS NOT NULL THEN RETURN 'NO_CLOSING'; END IF;
  SELECT investigation.root_run_id, investigation.owner_ref INTO v_root, v_owner FROM identity.investigation AS investigation
  WHERE investigation.investigation_id = p_investigation_id;
  IF NOT FOUND THEN RETURN 'NO_CLOSING'; END IF;
  INSERT INTO identity.investigation_report (investigation_id, report_version, report_id, owner_ref, root_run_id, outcome,
    story_outcome, failure_code, covered_rewrite_id, covered_rewrite_recorded_at, dossier_fingerprint, ladder_step, left_out,
    answer_rounds, story_rounds, writer_lineage, checker_lineage, artifact_refs, spent_micros, content_ciphertext,
    content_attestation, settings_version, answer_not_checked)
  VALUES (p_investigation_id, p_report_version, p_report_id, v_owner, v_root, p_outcome, p_story_outcome, p_failure_code,
    p_covered_rewrite_id, p_covered_rewrite_recorded_at, p_dossier_fingerprint, p_ladder_step, p_left_out, p_answer_rounds,
    p_story_rounds, p_writer_lineage, p_checker_lineage, p_artifact_refs, p_spent_micros, p_content, p_attestation, p_settings_version,
    p_answer_not_checked);
  v_recorded := identity.record_investigation_report(p_investigation_id, p_report_version, p_report_id);
  IF v_recorded IS DISTINCT FROM 'RECORDED' THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='INVESTIGATION_REPORT_CLOSING_MOVED';
  END IF;
  IF p_story_not_checked IS NOT NULL THEN
    INSERT INTO identity.report_story_not_checked (report_id, cause) VALUES (p_report_id, p_story_not_checked);
  END IF;
  RETURN 'RECORDED';
END;
$$;

-- 0169's writer of a public report, word for word, with the same two marks (22023 PUBLIC_REPORT_INVALID).
CREATE OR REPLACE FUNCTION identity.record_public_report_with_checks(p_report_id uuid, p_outcome text, p_story_outcome text, p_failure_code text, p_fingerprint text,
  p_ladder_step smallint, p_left_out integer, p_answer_rounds smallint, p_story_rounds smallint, p_writer_lineage jsonb, p_checker_lineage jsonb,
  p_artifact_refs jsonb, p_spent_micros bigint, p_content jsonb, p_attestation bytea, p_settings_version bigint, p_story_not_checked text,
  p_answer_not_checked text) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_row identity.public_report%ROWTYPE;
  v_secret bytea;
  v_expected bytea;
BEGIN
  IF p_report_id IS NULL OR p_outcome IS NULL OR (p_content IS NULL) <> (p_attestation IS NULL)
    OR (p_story_not_checked IS NOT NULL AND (p_story_not_checked !~ '^[A-Z][A-Z0-9_]{0,95}$' OR p_outcome = 'FAILED'
      OR p_story_outcome IS DISTINCT FROM 'READY_WITH_RESERVATION'))
    OR (p_answer_not_checked IS NOT NULL AND (p_answer_not_checked !~ '^[A-Z][A-Z0-9_]{0,95}$' OR p_outcome IS DISTINCT FROM 'READY_WITH_RESERVATION'
      OR p_checker_lineage IS NOT NULL)) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_REPORT_INVALID';
  END IF;
  SELECT * INTO v_row FROM identity.public_report AS report WHERE report.report_id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
  IF v_row.outcome IS NOT NULL THEN RETURN 'ALREADY'; END IF;
  IF p_content IS NOT NULL THEN
    IF NOT core.is_content_envelope(p_content) OR pg_catalog.octet_length(p_attestation) <> 32 THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CONTENT_ATTESTATION_REQUIRED';
    END IF;
    IF NOT core.run_private_content_is_live(v_row.carrier_run_id) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_CONTENT_ERASED';
    END IF;
    SELECT secret.secret INTO v_secret FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = v_row.carrier_run_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='CONTENT_ATTESTATION_SECRET_UNRESOLVED';
    END IF;
    v_expected := audit_crypto_internal.hmac(core.content_envelope_attestation_bytes(v_row.carrier_run_id, 'identity.public_report', p_report_id::text,
      'content_ciphertext', p_content), v_secret, 'sha256');
    IF audit_crypto_internal.digest(p_attestation, 'sha256') <> audit_crypto_internal.digest(v_expected, 'sha256') THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CONTENT_ATTESTATION_INVALID';
    END IF;
  END IF;
  UPDATE identity.public_report SET outcome = p_outcome, story_outcome = p_story_outcome, failure_code = p_failure_code, dossier_fingerprint = p_fingerprint,
    ladder_step = p_ladder_step, left_out = p_left_out, answer_rounds = p_answer_rounds, story_rounds = p_story_rounds, writer_lineage = p_writer_lineage,
    checker_lineage = p_checker_lineage, artifact_refs = p_artifact_refs, spent_micros = p_spent_micros, settings_version = p_settings_version, recorded_at = clock_timestamp(),
    answer_not_checked = p_answer_not_checked,
    content_ciphertext = p_content, content_attestation = p_attestation
  WHERE report_id = p_report_id;
  IF p_story_not_checked IS NOT NULL THEN
    INSERT INTO identity.public_report_story_not_checked (report_id, cause) VALUES (p_report_id, p_story_not_checked);
  END IF;
  RETURN 'RECORDED';
END;
$$;

-- 0169's writer of a dig's rewrite, word for word, with the mark on the row (22023 PATH_REWRITE_INVALID for a mark the rule refuses).
CREATE OR REPLACE FUNCTION identity.record_path_rewrite_with_check(p_rewrite_id uuid, p_dig_run_id uuid, p_parent_answer_version integer,
  p_based_on_rewrite_id uuid, p_outcome text, p_failure_code text, p_fate_before text, p_fate_after text,
  p_verdict_outcome text, p_verdict_scope text, p_writer_lineage jsonb, p_checker_lineage jsonb, p_rounds smallint,
  p_artifact_refs jsonb, p_content jsonb, p_attestation bytea, p_settings_version bigint, p_not_checked text) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_turn identity.path_rewrite_turn%ROWTYPE;
  v_owner uuid;
  v_base uuid;
BEGIN
  IF p_rewrite_id IS NULL OR p_dig_run_id IS NULL OR p_artifact_refs IS NULL
    OR (p_not_checked IS NOT NULL AND (p_not_checked !~ '^[A-Z][A-Z0-9_]{0,95}$' OR p_outcome IS DISTINCT FROM 'READY_WITH_RESERVATION'
      OR p_checker_lineage IS NOT NULL)) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PATH_REWRITE_INVALID';
  END IF;
  SELECT * INTO v_turn FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_dig_run_id;
  IF NOT FOUND THEN RETURN 'NO_TURN'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || LEAST(p_dig_run_id, v_turn.parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || GREATEST(p_dig_run_id, v_turn.parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:path-rewrite:' || v_turn.parent_run_id::text || ':' || v_turn.position_ref, 0));
  v_owner := identity.web_evidence_run_owner(p_dig_run_id);
  IF v_owner IS NULL OR identity.web_evidence_run_owner(v_turn.parent_run_id) IS DISTINCT FROM v_owner THEN RETURN 'NOT_LIVE'; END IF;
  -- Read again under the locks: a deletion that committed meanwhile took the turn with it.
  SELECT * INTO v_turn FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_dig_run_id;
  IF NOT FOUND THEN RETURN 'NO_TURN'; END IF;
  IF EXISTS (SELECT 1 FROM identity.path_rewrite AS rewrite WHERE rewrite.run_id = p_dig_run_id OR rewrite.rewrite_id = p_rewrite_id) THEN
    RETURN 'ALREADY';
  END IF;
  IF EXISTS (SELECT 1 FROM identity.path_rewrite_turn AS turn
      WHERE turn.parent_run_id = v_turn.parent_run_id AND turn.position_ref = v_turn.position_ref AND turn.path_seq < v_turn.path_seq
        AND NOT EXISTS (SELECT 1 FROM identity.path_rewrite AS rewrite WHERE rewrite.run_id = turn.run_id)) THEN
    RETURN 'WAIT_TURN';
  END IF;
  SELECT rewrite.rewrite_id INTO v_base FROM identity.path_rewrite AS rewrite
  WHERE rewrite.parent_run_id = v_turn.parent_run_id AND rewrite.position_ref = v_turn.position_ref
    AND rewrite.path_seq < v_turn.path_seq AND rewrite.outcome IN ('READY','READY_WITH_RESERVATION')
  ORDER BY rewrite.path_seq DESC LIMIT 1;
  IF v_base IS DISTINCT FROM p_based_on_rewrite_id THEN RETURN 'BASE_MOVED'; END IF;
  INSERT INTO identity.path_rewrite (rewrite_id, run_id, owner_ref, parent_run_id, parent_answer_version, position_ref, path_seq,
    based_on_rewrite_id, outcome, failure_code, fate_before, fate_after, verdict_outcome, verdict_scope, writer_lineage,
    checker_lineage, rounds, artifact_refs, content_ciphertext, content_attestation, settings_version, not_checked)
  VALUES (p_rewrite_id, p_dig_run_id, v_owner, v_turn.parent_run_id, p_parent_answer_version, v_turn.position_ref,
    v_turn.path_seq, p_based_on_rewrite_id, p_outcome, p_failure_code, p_fate_before, p_fate_after, p_verdict_outcome,
    p_verdict_scope, p_writer_lineage, p_checker_lineage, p_rounds, p_artifact_refs, p_content, p_attestation, p_settings_version, p_not_checked);
  RETURN 'RECORDED';
END;
$$;

-- 0169's writer of a dig's rewrite held to the path's whole line, word for word, through the writer above.
CREATE OR REPLACE FUNCTION identity.record_path_rewrite_in_line_with_check(p_line_base_kind text, p_line_base_id uuid, p_rewrite_id uuid,
  p_dig_run_id uuid, p_parent_answer_version integer, p_based_on_rewrite_id uuid, p_outcome text, p_failure_code text,
  p_fate_before text, p_fate_after text, p_verdict_outcome text, p_verdict_scope text, p_writer_lineage jsonb,
  p_checker_lineage jsonb, p_rounds smallint, p_artifact_refs jsonb, p_content jsonb, p_attestation bytea, p_settings_version bigint, p_not_checked text) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_turn identity.path_rewrite_turn%ROWTYPE;
  v_front record;
BEGIN
  IF p_rewrite_id IS NULL OR p_dig_run_id IS NULL OR p_artifact_refs IS NULL
    OR (p_not_checked IS NOT NULL AND (p_not_checked !~ '^[A-Z][A-Z0-9_]{0,95}$' OR p_outcome IS DISTINCT FROM 'READY_WITH_RESERVATION'
      OR p_checker_lineage IS NOT NULL)) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PATH_REWRITE_INVALID';
  END IF;
  SELECT * INTO v_turn FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_dig_run_id;
  IF NOT FOUND THEN RETURN 'NO_TURN'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || LEAST(p_dig_run_id, v_turn.parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || GREATEST(p_dig_run_id, v_turn.parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:path-rewrite:' || v_turn.parent_run_id::text || ':' || v_turn.position_ref, 0));
  SELECT * INTO v_turn FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_dig_run_id;
  IF NOT FOUND THEN RETURN 'NO_TURN'; END IF;
  IF NOT EXISTS (SELECT 1 FROM identity.path_rewrite AS rewrite WHERE rewrite.run_id = p_dig_run_id OR rewrite.rewrite_id = p_rewrite_id) THEN
    SELECT * INTO v_front FROM identity.path_line_front(v_turn.parent_run_id, v_turn.position_ref, v_turn.taken_at);
    IF v_front.waiting > 0 THEN RETURN 'WAIT_TURN'; END IF;
    IF v_front.base_kind IS DISTINCT FROM p_line_base_kind OR v_front.base_id IS DISTINCT FROM p_line_base_id THEN RETURN 'BASE_MOVED'; END IF;
  END IF;
  RETURN identity.record_path_rewrite_with_check(p_rewrite_id, p_dig_run_id, p_parent_answer_version, p_based_on_rewrite_id, p_outcome,
    p_failure_code, p_fate_before, p_fate_after, p_verdict_outcome, p_verdict_scope, p_writer_lineage, p_checker_lineage, p_rounds,
    p_artifact_refs, p_content, p_attestation, p_settings_version, p_not_checked);
END;
$$;

-- 0197's writer of a later attempt's row, word for word, with the mark on the row.
CREATE OR REPLACE FUNCTION identity.record_path_rewrite_attempt_with_check(p_attempt smallint, p_line_base_kind text, p_line_base_id uuid,
  p_rewrite_id uuid, p_dig_run_id uuid, p_parent_answer_version integer, p_based_on_rewrite_id uuid, p_outcome text, p_failure_code text,
  p_fate_before text, p_fate_after text, p_verdict_outcome text, p_verdict_scope text, p_writer_lineage jsonb,
  p_checker_lineage jsonb, p_rounds smallint, p_artifact_refs jsonb, p_content jsonb, p_attestation bytea, p_settings_version bigint, p_not_checked text) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_turn identity.path_rewrite_turn%ROWTYPE;
  v_front record;
  v_owner uuid;
BEGIN
  IF p_attempt IS NULL OR p_attempt NOT BETWEEN 2 AND 3 OR p_rewrite_id IS NULL OR p_dig_run_id IS NULL OR p_artifact_refs IS NULL
    OR (p_not_checked IS NOT NULL AND (p_not_checked !~ '^[A-Z][A-Z0-9_]{0,95}$' OR p_outcome IS DISTINCT FROM 'READY_WITH_RESERVATION'
      OR p_checker_lineage IS NOT NULL)) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PATH_REWRITE_INVALID';
  END IF;
  SELECT * INTO v_turn FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_dig_run_id AND turn.attempt = p_attempt;
  IF NOT FOUND THEN RETURN 'NO_TURN'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || LEAST(p_dig_run_id, v_turn.parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || GREATEST(p_dig_run_id, v_turn.parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:path-rewrite:' || v_turn.parent_run_id::text || ':' || v_turn.position_ref, 0));
  v_owner := identity.web_evidence_run_owner(p_dig_run_id);
  IF v_owner IS NULL OR identity.web_evidence_run_owner(v_turn.parent_run_id) IS DISTINCT FROM v_owner THEN RETURN 'NOT_LIVE'; END IF;
  -- Read again under the locks: a deletion that committed meanwhile took the turn with it.
  SELECT * INTO v_turn FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_dig_run_id AND turn.attempt = p_attempt;
  IF NOT FOUND THEN RETURN 'NO_TURN'; END IF;
  IF EXISTS (SELECT 1 FROM identity.path_rewrite AS rewrite WHERE (rewrite.run_id = p_dig_run_id AND rewrite.attempt = p_attempt)
      OR rewrite.rewrite_id = p_rewrite_id) THEN
    RETURN 'ALREADY';
  END IF;
  SELECT * INTO v_front FROM identity.path_line_front(v_turn.parent_run_id, v_turn.position_ref, v_turn.taken_at);
  IF v_front.waiting > 0 THEN RETURN 'WAIT_TURN'; END IF;
  IF v_front.base_kind IS DISTINCT FROM p_line_base_kind OR v_front.base_id IS DISTINCT FROM p_line_base_id THEN RETURN 'BASE_MOVED'; END IF;
  INSERT INTO identity.path_rewrite (rewrite_id, run_id, owner_ref, parent_run_id, parent_answer_version, position_ref, path_seq,
    based_on_rewrite_id, outcome, failure_code, fate_before, fate_after, verdict_outcome, verdict_scope, writer_lineage,
    checker_lineage, rounds, artifact_refs, content_ciphertext, content_attestation, settings_version, attempt, not_checked)
  VALUES (p_rewrite_id, p_dig_run_id, v_owner, v_turn.parent_run_id, p_parent_answer_version, v_turn.position_ref,
    v_turn.path_seq, p_based_on_rewrite_id, p_outcome, p_failure_code, p_fate_before, p_fate_after, p_verdict_outcome,
    p_verdict_scope, p_writer_lineage, p_checker_lineage, p_rounds, p_artifact_refs, p_content, p_attestation, p_settings_version, p_attempt, p_not_checked);
  RETURN 'RECORDED';
END;
$$;

-- 0169's writer of a public dig's line, word for word, with one more value: the mark of a public dig's own rewrite served not checked, on
-- the row, only on the dig's own turn (PUBLIC_DIG); a climb's row never carries it. A mark the rules refuse is refused before anything is
-- written, 22023 PATH_UPDATE_INVALID.
CREATE OR REPLACE FUNCTION identity.record_public_path_update_with_check(p_update_id uuid, p_based_on_kind text, p_based_on_id uuid, p_outcome text,
  p_failure_code text, p_changed boolean, p_fate_before text, p_fate_after text, p_writer_lineage jsonb, p_checker_lineage jsonb,
  p_rounds smallint, p_artifact_refs jsonb, p_content jsonb, p_attestation bytea, p_settings_version bigint, p_not_checked text) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_turn identity.path_update_turn%ROWTYPE;
  v_front record;
BEGIN
  IF p_update_id IS NULL OR p_artifact_refs IS NULL
    OR (p_not_checked IS NOT NULL AND (p_not_checked !~ '^[A-Z][A-Z0-9_]{0,95}$' OR p_outcome IS DISTINCT FROM 'READY_WITH_RESERVATION'
      OR p_checker_lineage IS NOT NULL)) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PATH_UPDATE_INVALID';
  END IF;
  SELECT * INTO v_turn FROM identity.path_update_turn AS turn WHERE turn.update_id = p_update_id;
  IF NOT FOUND THEN RETURN 'NO_TURN'; END IF;
  IF p_not_checked IS NOT NULL AND v_turn.kind <> 'PUBLIC_DIG' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PATH_UPDATE_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || LEAST(v_turn.run_id, v_turn.parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || GREATEST(v_turn.run_id, v_turn.parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:path-rewrite:' || v_turn.parent_run_id::text || ':' || v_turn.position_ref, 0));
  IF identity.web_evidence_run_owner(v_turn.run_id) IS NULL THEN RETURN 'NOT_LIVE'; END IF;
  IF NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = v_turn.run_id) THEN RETURN 'NO_TURN'; END IF;
  IF EXISTS (SELECT 1 FROM identity.path_update AS path_update WHERE path_update.update_id = p_update_id) THEN RETURN 'ALREADY'; END IF;
  SELECT * INTO v_front FROM identity.path_line_front(v_turn.parent_run_id, v_turn.position_ref, v_turn.taken_at);
  IF v_front.waiting > 0 THEN RETURN 'WAIT_TURN'; END IF;
  IF v_front.base_kind IS DISTINCT FROM p_based_on_kind OR v_front.base_id IS DISTINCT FROM p_based_on_id THEN RETURN 'BASE_MOVED'; END IF;
  INSERT INTO identity.path_update (update_id, run_id, owner_ref, parent_run_id, position_ref, based_on_kind, based_on_id, outcome,
    failure_code, changed, fate_before, fate_after, writer_lineage, checker_lineage, rounds, artifact_refs, content_ciphertext,
    content_attestation, settings_version, not_checked)
  VALUES (p_update_id, v_turn.run_id, v_turn.owner_ref, v_turn.parent_run_id, v_turn.position_ref, p_based_on_kind, p_based_on_id,
    p_outcome, p_failure_code, p_changed, p_fate_before, p_fate_after, p_writer_lineage, p_checker_lineage, p_rounds, p_artifact_refs,
    p_content, p_attestation, p_settings_version, p_not_checked);
  RETURN 'RECORDED';
END;
$$;

-- 0255's record of the one check's verdict, word for word, but a dig whose own rewrite was served not checked never takes NOTHING_NEW:
-- no AI read that text, so the one check must (NOT_NOTHING_NEW, and the runner runs the check). It keeps 0250's owner, settings and grants.
CREATE OR REPLACE FUNCTION dig_check.record_verdict(p_run_id uuid, p_round smallint, p_verdict text, p_reason text, p_check_ref uuid,
  p_judged_update_id uuid, p_problem text[], p_proposal jsonb, p_attestation bytea, p_possibly_illegal boolean, p_settings_version bigint) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig identity.public_contribution%ROWTYPE;
  v_row identity.path_update%ROWTYPE;
  v_settled text;
BEGIN
  IF p_run_id IS NULL OR p_round IS NULL OR p_verdict IS NULL OR p_verdict NOT IN ('ALLOWED','REFUSED','NOTHING_NEW','OFFER_CHECKED') OR p_check_ref IS NULL
    OR (p_verdict = 'REFUSED') <> (p_reason IS NOT NULL) OR (p_verdict = 'NOTHING_NEW' AND p_round <> 1)
    OR (p_verdict = 'OFFER_CHECKED' AND p_round < 2)
    OR (p_verdict <> 'NOTHING_NEW' AND p_judged_update_id IS NULL) OR (p_proposal IS NULL) <> (p_attestation IS NULL)
    OR (p_verdict <> 'REFUSED' AND (p_proposal IS NOT NULL OR pg_catalog.cardinality(COALESCE(p_problem, '{}'::text[])) > 0))
    OR (p_reason = 'OFF_TOPIC' AND p_proposal IS NOT NULL) OR p_possibly_illegal IS NULL OR (p_possibly_illegal AND p_reason IS DISTINCT FROM 'CONTENT') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_CHECK_INVALID';
  END IF;
  SELECT * INTO v_dig FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM dig_check.verdict AS judged WHERE judged.dig_run_id = p_run_id AND judged.round = p_round) OR v_dig.outcome IS NOT NULL THEN
    RETURN 'ALREADY';
  END IF;
  IF dig_check.current_round(p_run_id) <> p_round THEN RETURN 'NOT_CURRENT'; END IF;
  IF p_verdict = 'NOTHING_NEW' AND (NOT EXISTS (SELECT 1 FROM identity.dig_pick_set AS picked WHERE picked.run_id = p_run_id AND picked.nothing_typed)
      OR EXISTS (SELECT 1 FROM identity.dig_pick AS pick WHERE pick.run_id = p_run_id AND pick.author <> 'AI_SUGGESTION')
      OR EXISTS (SELECT 1 FROM identity.web_search AS searched WHERE searched.run_id = p_run_id)
      OR EXISTS (SELECT 1 FROM identity.web_page AS page WHERE page.run_id = p_run_id)
      OR EXISTS (SELECT 1 FROM identity.web_extract AS extract WHERE extract.run_id = p_run_id)
      OR EXISTS (SELECT 1 FROM identity.path_update AS marked JOIN identity.path_update_turn AS turn ON turn.update_id = marked.update_id
        WHERE marked.run_id = p_run_id AND turn.kind = 'PUBLIC_DIG' AND marked.not_checked IS NOT NULL)) THEN
    RETURN 'NOT_NOTHING_NEW';
  END IF;
  IF p_judged_update_id IS NOT NULL THEN
    SELECT judged.* INTO v_row FROM identity.path_update AS judged JOIN identity.path_update_turn AS turn ON turn.update_id = judged.update_id
    WHERE judged.update_id = p_judged_update_id AND judged.run_id = p_run_id AND turn.kind = 'PUBLIC_DIG' AND judged.outcome <> 'FAILED'
      AND NOT EXISTS (SELECT 1 FROM identity.path_update_turn AS later WHERE later.run_id = turn.run_id AND later.climb_step = 0
        AND later.attempt > turn.attempt);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_CHECK_INVALID'; END IF;
  END IF;
  IF p_verdict = 'OFFER_CHECKED' AND NOT EXISTS (SELECT 1 FROM dig_check.verdict AS refused
      JOIN dig_check.submission AS sent ON sent.dig_run_id = refused.dig_run_id AND sent.round = p_round
      WHERE refused.dig_run_id = p_run_id AND refused.round = p_round - 1 AND refused.verdict = 'REFUSED' AND refused.proposal_ciphertext IS NOT NULL
        AND pg_catalog.cardinality(sent.edited_pointers) = 0 AND sent.opened_at IS NOT NULL
        AND v_row.based_on_kind IS NOT DISTINCT FROM refused.judged_base_kind AND v_row.based_on_id IS NOT DISTINCT FROM refused.judged_base_id) THEN
    RETURN 'NOT_AS_OFFERED';
  END IF;
  INSERT INTO dig_check.verdict (dig_run_id, round, verdict, reason, check_ref, judged_update_id, judged_base_kind, judged_base_id,
    problem_pointers, proposal_ciphertext, proposal_attestation, possibly_illegal, taken_from_round, settings_version)
  VALUES (p_run_id, p_round, p_verdict, p_reason, p_check_ref, p_judged_update_id, v_row.based_on_kind, v_row.based_on_id, COALESCE(p_problem, '{}'::text[]),
    p_proposal, p_attestation, p_possibly_illegal, CASE WHEN p_verdict = 'OFFER_CHECKED' THEN p_round - 1 END, p_settings_version);
  v_settled := identity.settle_public_contribution(p_run_id, CASE WHEN p_verdict = 'REFUSED' THEN 'REFUSED' ELSE 'ALLOWED' END, p_check_ref);
  IF v_settled <> 'RECORDED' THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DIG_CHECK_NOT_SETTLED'; END IF;
  IF p_verdict = 'REFUSED' AND NOT EXISTS (SELECT 1 FROM identity.public_contribution_refusal AS refusal WHERE refusal.dig_run_id = p_run_id) THEN
    INSERT INTO identity.public_contribution_refusal (dig_run_id, reason) VALUES (p_run_id, p_reason);
  END IF;
  RETURN 'RECORDED';
END;
$$;

-- 4. The readers -------------------------------------------------------------------------------------------------------------------
-- 0197's shape of a turn and its row (private), restated in place with `not_checked`: whether the row is marked (false for a turn with no
-- row yet). Its readers (0197's identity.path_rewrites_json and the export's reader) carry it as one more member.
CREATE OR REPLACE FUNCTION identity.path_rewrite_entry_json(p_turn identity.path_rewrite_turn) RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path=pg_catalog
AS $$
  SELECT jsonb_build_object('run_id', p_turn.run_id, 'parent_run_id', p_turn.parent_run_id, 'position_ref', p_turn.position_ref,
    'path_seq', p_turn.path_seq, 'taken_at', p_turn.taken_at, 'state', COALESCE(rewrite.outcome, 'WRITING'),
    'rewrite_id', rewrite.rewrite_id, 'parent_answer_version', rewrite.parent_answer_version,
    'based_on_rewrite_id', rewrite.based_on_rewrite_id, 'failure_code', rewrite.failure_code,
    'fate_before', rewrite.fate_before, 'fate_after', rewrite.fate_after, 'verdict_outcome', rewrite.verdict_outcome,
    'verdict_scope', rewrite.verdict_scope, 'writer_lineage', rewrite.writer_lineage, 'checker_lineage', rewrite.checker_lineage,
    'rounds', rewrite.rounds, 'artifact_refs', rewrite.artifact_refs, 'recorded_at', rewrite.recorded_at,
    'content', rewrite.content_ciphertext, 'attempt', p_turn.attempt, 'not_checked', rewrite.not_checked IS NOT NULL)
  FROM (SELECT 1) AS one LEFT JOIN identity.path_rewrite AS rewrite ON rewrite.run_id = p_turn.run_id AND rewrite.attempt = p_turn.attempt
$$;

-- The owner's: under 0136's own rule for the person's reports, null when the debate is not this account's or is in no investigation; else
-- each report of its investigation whose story (0259's mark) or answer (this step's) was served not checked, oldest version first:
-- [{report_id, story_not_checked, answer_not_checked}] ([] when none).
CREATE OR REPLACE FUNCTION identity.read_report_checks(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_investigation uuid;
BEGIN
  IF NOT identity.page_memory_run_owned(p_owner_ref, p_run_id) THEN RETURN NULL; END IF;
  SELECT member.investigation_id INTO v_investigation FROM identity.investigation_member AS member
  WHERE member.run_id = p_run_id AND member.owner_ref = p_owner_ref;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('report_id', marked.report_id,
      'story_not_checked', marked.story_not_checked, 'answer_not_checked', marked.answer_not_checked) ORDER BY marked.report_version)
    FROM (SELECT report.report_id, report.report_version,
        EXISTS (SELECT 1 FROM identity.report_story_not_checked AS mark WHERE mark.report_id = report.report_id) AS story_not_checked,
        report.answer_not_checked IS NOT NULL AS answer_not_checked
      FROM identity.investigation_report AS report WHERE report.investigation_id = v_investigation) AS marked
    WHERE marked.story_not_checked OR marked.answer_not_checked), '[]'::jsonb);
END;
$$;

-- The public page's: 0206's reader, the same rows in the same order, each also saying whether its story and its answer were served not
-- checked.
CREATE OR REPLACE FUNCTION identity.read_public_debate_report_outcomes_v3(p_publication_ref uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('report_version', copy.report_version, 'outcome', report.outcome,
      'story_not_checked', EXISTS (SELECT 1 FROM identity.public_report_story_not_checked AS mark WHERE mark.report_id = report.report_id),
      'answer_not_checked', report.answer_not_checked IS NOT NULL)
      ORDER BY copy.report_version), '[]'::jsonb)
  FROM identity.public_debate_report AS copy JOIN identity.public_report AS report ON report.report_id = copy.report_id
  WHERE copy.publication_ref = p_publication_ref AND NOT identity.public_review_report_off(p_publication_ref, copy.report_id, report.requested_at)
    AND core.run_is_published(core.run_of_publication(p_publication_ref), p_publication_ref)
$$;

-- 5. Owners ------------------------------------------------------------------------------------------------------------------------
-- Each new writer takes the owner of the writer it twins (so it may write that writer's table, as its definer), the owner's reader the
-- owner of 0136's reader of the person's reports, and the page's reader the owner of 0206's; the restated shape keeps its owner. The step
-- refuses to apply where an owner could not write or read what its function writes or reads, or run what it calls; a report writer's
-- owner also reads the report's row, as 0259's guard does on its behalf when the story's mark is written.
-- n1: reviewed gives only the eight new functions the owners of the functions they twin or stand beside and checks what each may use; the restated shape keeps its owner
DO $rewrite_and_answer_not_checked_owner$
DECLARE
  v_pair text[];
  v_owner name;
BEGIN
  FOREACH v_pair SLICE 1 IN ARRAY ARRAY[
    ARRAY['identity.record_investigation_report_with_checks(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text)', 'identity.record_investigation_report_version_with_settings(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint)'],
    ARRAY['identity.record_public_report_with_checks(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text)', 'identity.record_public_report_with_settings(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint)'],
    ARRAY['identity.record_path_rewrite_with_check(uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)', 'identity.record_path_rewrite_with_settings(uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint)'],
    ARRAY['identity.record_path_rewrite_in_line_with_check(text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)', 'identity.record_path_rewrite_in_line_with_settings(text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint)'],
    ARRAY['identity.record_path_rewrite_attempt_with_check(smallint,text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)', 'identity.record_path_rewrite_attempt(smallint,text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint)'],
    ARRAY['identity.record_public_path_update_with_check(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)', 'identity.record_public_path_update_with_settings(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint)'],
    ARRAY['identity.read_report_checks(uuid,uuid)', 'identity.read_investigation_reports(uuid,uuid)'],
    ARRAY['identity.read_public_debate_report_outcomes_v3(uuid)', 'identity.read_public_debate_report_outcomes(uuid)']] LOOP
    SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p WHERE p.oid = v_pair[2]::regprocedure;
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_pair[1], v_owner);
    IF NOT pg_catalog.has_function_privilege(v_owner, v_pair[2], 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REWRITE_AND_ANSWER_NOT_CHECKED_OWNER_UNABLE';
    END IF;
  END LOOP;
  IF NOT pg_catalog.has_table_privilege((SELECT pg_catalog.pg_get_userbyid(p.proowner) FROM pg_catalog.pg_proc AS p
        WHERE p.oid = 'identity.record_investigation_report_with_checks(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text)'::regprocedure), 'identity.report_story_not_checked', 'INSERT')
    OR NOT pg_catalog.has_table_privilege((SELECT pg_catalog.pg_get_userbyid(p.proowner) FROM pg_catalog.pg_proc AS p
        WHERE p.oid = 'identity.record_public_report_with_checks(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text)'::regprocedure), 'identity.public_report_story_not_checked', 'INSERT')
    OR NOT pg_catalog.has_table_privilege((SELECT pg_catalog.pg_get_userbyid(p.proowner) FROM pg_catalog.pg_proc AS p
        WHERE p.oid = 'identity.record_investigation_report_with_checks(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text)'::regprocedure), 'identity.investigation_report', 'SELECT')
    OR NOT pg_catalog.has_table_privilege((SELECT pg_catalog.pg_get_userbyid(p.proowner) FROM pg_catalog.pg_proc AS p
        WHERE p.oid = 'identity.record_public_report_with_checks(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text)'::regprocedure), 'identity.public_report', 'SELECT')
    OR NOT pg_catalog.has_table_privilege((SELECT pg_catalog.pg_get_userbyid(p.proowner) FROM pg_catalog.pg_proc AS p
        WHERE p.oid = 'identity.read_report_checks(uuid,uuid)'::regprocedure), 'identity.report_story_not_checked', 'SELECT')
    OR NOT pg_catalog.has_table_privilege((SELECT pg_catalog.pg_get_userbyid(p.proowner) FROM pg_catalog.pg_proc AS p
        WHERE p.oid = 'identity.read_public_debate_report_outcomes_v3(uuid)'::regprocedure), 'identity.public_report_story_not_checked', 'SELECT') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REWRITE_AND_ANSWER_NOT_CHECKED_OWNER_UNABLE';
  END IF;
END
$rewrite_and_answer_not_checked_owner$;

-- 6. Grants ------------------------------------------------------------------------------------------------------------------------
-- Only the new functions. The six writers to the cross-account marker (the runner's login, as 0197's attempt writer and 0206's writers);
-- the owner's reader to the API's billing role, as 0136's reader of the person's reports, and the page's reader to the runtime role, as
-- 0206's. The restated shape keeps its grants (none).
REVOKE ALL ON FUNCTION identity.record_investigation_report_with_checks(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text),
  identity.record_public_report_with_checks(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text),
  identity.record_path_rewrite_with_check(uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text),
  identity.record_path_rewrite_in_line_with_check(text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text),
  identity.record_path_rewrite_attempt_with_check(smallint,text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text),
  identity.record_public_path_update_with_check(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text),
  identity.read_report_checks(uuid,uuid), identity.read_public_debate_report_outcomes_v3(uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.record_investigation_report_with_checks(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.record_public_report_with_checks(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.record_path_rewrite_with_check(uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.record_path_rewrite_in_line_with_check(text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.record_path_rewrite_attempt_with_check(smallint,text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.record_public_path_update_with_check(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_report_checks(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.read_public_debate_report_outcomes_v3(uuid) TO debateai_runtime;

-- 7. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ----------------------------------------------------------------------
DO $rewrite_and_answer_not_checked_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.path_rewrite'::regclass AND k.conname = 'path_rewrite_outcome_shape'
      AND k.convalidated AND pg_catalog.pg_get_constraintdef(k.oid) LIKE '%not_checked IS NOT NULL%')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.investigation_report'::regclass
      AND k.conname = 'investigation_report_shape' AND k.convalidated AND pg_catalog.pg_get_constraintdef(k.oid) LIKE '%answer_not_checked IS NOT NULL%')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.public_report'::regclass
      AND k.conname = 'public_report_answer_not_checked_check' AND k.convalidated
      AND pg_catalog.pg_get_constraintdef(k.oid) LIKE '%(outcome IS DISTINCT FROM %')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.path_update'::regclass AND k.conname = 'path_update_outcome_shape'
      AND k.convalidated AND pg_catalog.pg_get_constraintdef(k.oid) LIKE '%not_checked IS NOT NULL%') THEN
    RAISE EXCEPTION 'REWRITE_AND_ANSWER_NOT_CHECKED_CONTRACT rules';
  END IF;
  -- 0255's verdict, restated: still a definer on 0250's path, the cross-account marker's alone, and the mark keeps a dig from NOTHING_NEW.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p
      WHERE p.oid = 'dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)'::regprocedure AND p.prosecdef
        AND p.proconfig = '{"search_path=pg_catalog, pg_temp"}'::text[] AND pg_catalog.pg_get_functiondef(p.oid) LIKE '%marked.not_checked IS NOT NULL%')
    OR pg_catalog.has_function_privilege('debateai_runtime', 'dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('debateai_rls_all_accounts', 'dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)', 'EXECUTE') THEN
    RAISE EXCEPTION 'REWRITE_AND_ANSWER_NOT_CHECKED_CONTRACT verdict';
  END IF;
  FOREACH v_name IN ARRAY ARRAY[
    'identity.record_investigation_report_with_checks(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text)',
    'identity.record_public_report_with_checks(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text)',
    'identity.record_path_rewrite_with_check(uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)',
    'identity.record_path_rewrite_in_line_with_check(text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)',
    'identity.record_path_rewrite_attempt_with_check(smallint,text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)',
    'identity.record_public_path_update_with_check(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)',
    'identity.read_report_checks(uuid,uuid)', 'identity.read_public_debate_report_outcomes_v3(uuid)'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]) THEN
      RAISE EXCEPTION 'REWRITE_AND_ANSWER_NOT_CHECKED_CONTRACT definers %', v_name;
    END IF;
    -- The writers the marker's alone; the owner's reader the billing role's and the page's reader the runtime role's (and every role
    -- that holds them).
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (CASE
          WHEN v_name = 'identity.read_report_checks(uuid,uuid)' THEN pg_catalog.pg_has_role(v_role, 'debateai_billing_runtime', 'USAGE')
          WHEN v_name = 'identity.read_public_debate_report_outcomes_v3(uuid)' THEN pg_catalog.pg_has_role(v_role, 'debateai_runtime', 'USAGE')
          ELSE v_role = 'debateai_rls_all_accounts' END) THEN
        RAISE EXCEPTION 'REWRITE_AND_ANSWER_NOT_CHECKED_CONTRACT privileges % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
END
$rewrite_and_answer_not_checked_contract$;
