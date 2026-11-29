-- 0196 · A dig's last step gets another try (migrations/lineage/README.md "A dig's last step gets another try (0196)").
--
-- Plain words. A dig on a public debate ends in its write-back: its rewrite of the path it dug (step 0 of the path's line), the
-- AI check on it, the page's copy, the climb above it and the main answer. When one of those ended FAILED for good on our side,
-- nothing could ever write it again: the turn table took one turn per dig and step, the rewrite's id was worked out from the dig
-- and the step, and a contribution, once settled, could never change. Now a dig's last step has numbered attempts, at most three:
--   identity.path_update_turn.attempt   1 for every turn there is (the default), 2 or 3 for a later attempt's turn. A dig takes one
--                                        turn per step and attempt (path_update_turn_once, now over the three columns). A later
--                                        attempt's turn is taken at the END of the path's line, so it writes on the newest text
--                                        and carries its own date; the earlier attempt's FAILED row stays as history.
--   identity.dig_attempt                  one row per later attempt of a public dig (2 or 3): what it is for (CONTRIBUTION: the
--                                        rewrite and its check; CLIMB: the levels above and the main answer), who opened it (the
--                                        runner's sweep once after a new release, naming that release; or the Owner on the Team
--                                        page, naming the staff operation), the writer and checker the Owner chose, if any.
--                                        Append-only. It goes with the contribution (and with the account).
--   identity.dig_attempt_end              when a CLIMB attempt ended, and how (the runner's mark); a CONTRIBUTION attempt ends when
--                                        its contribution settles again. Append-only.
-- What changes in earlier functions, each so that a later attempt is read as the dig's step and the earlier one as history:
--   identity.guard_public_debate_record   a contribution settled UNAVAILABLE may go back to unsettled, only inside the transaction
--                                        that opened a CONTRIBUTION attempt for it (identity.open_dig_attempt below).
--   identity.path_line_entries            a public dig's turn that a later attempt of the same step superseded holds nothing.
--   identity.read_public_checks_passed    the dig's newest step-0 row only, and the publication check's give-up counted from the
--                                        newest attempt's opening.
--   identity.debate_nothing_runs          an unfinished public dig keeps its page texts and passages while another attempt may still
--                                        come (settled UNAVAILABLE in the last 14 days, fewer than three attempts); a dig whose
--                                        write-back succeeded or ended for good lets them go, as before.
-- New functions: identity.take_public_path_turn_attempt (a turn of a later attempt), identity.open_dig_attempt,
-- identity.read_dig_attempts, identity.record_dig_attempt_end, identity.read_dig_attempt_candidates (the release sweep's list),
-- identity.read_open_climb_attempts, identity.failed_dig_steps (the Team page's list, codes and ids only), and the Owner's two
-- doors staff.read_failed_dig_steps and staff.open_dig_retry, and identity.read_data_export_dig_attempts (the account's export).
-- No question, answer or path text is stored or returned.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
-- n1: keeps-verifier
--   drained         it swaps 0138's UNIQUE (run_id, climb_step) on identity.path_update_turn for one over the attempt too, adds the
--                   attempt column, and redefines 0137's contribution guard, 0138's line rule, 0147's list of passed checks and
--                   0149's passage rule in place; 0137's, 0138's, 0139's, 0147's and 0149's postconditions digest them
--                   (amendsPostconditionsOf). The owner chose a second try knowing the upload may need a short stop of the site. Every
--                   function keeps its signature and its results for a dig with one attempt, so a release before it reads the same.
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule, as 0131 to 0147: no request role can SELECT the two new tables.
--
-- Replay-safe in the repository's form: ADD COLUMN IF NOT EXISTS, DROP/ADD CONSTRAINT by name, CREATE TABLE / INDEX IF NOT EXISTS,
-- CREATE OR REPLACE FUNCTION, DROP TRIGGER IF EXISTS before CREATE TRIGGER, core.install_truncate_guard (idempotent, 0056).

-- 1. A turn's attempt ---------------------------------------------------------------------------------------------------------
ALTER TABLE identity.path_update_turn ADD COLUMN IF NOT EXISTS attempt smallint NOT NULL DEFAULT 1;
ALTER TABLE identity.path_update_turn DROP CONSTRAINT IF EXISTS path_update_turn_attempt_check;
ALTER TABLE identity.path_update_turn ADD CONSTRAINT path_update_turn_attempt_check CHECK (attempt BETWEEN 1 AND 3);
ALTER TABLE identity.path_update_turn DROP CONSTRAINT IF EXISTS path_update_turn_once;
ALTER TABLE identity.path_update_turn ADD CONSTRAINT path_update_turn_once UNIQUE (run_id, climb_step, attempt);

-- 2. The later attempts ---------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS identity.dig_attempt (
  dig_run_id uuid NOT NULL REFERENCES identity.public_contribution(dig_run_id) ON DELETE CASCADE,
  attempt smallint NOT NULL CONSTRAINT dig_attempt_number_check CHECK (attempt BETWEEN 2 AND 3),
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  step text NOT NULL CONSTRAINT dig_attempt_step_check CHECK (step IN ('CONTRIBUTION','CLIMB')),
  opened_by text NOT NULL CONSTRAINT dig_attempt_opened_by_check CHECK (opened_by IN ('SWEEP','STAFF')),
  release_key text CONSTRAINT dig_attempt_release_check CHECK (release_key IS NULL OR release_key ~ '^[A-Za-z0-9._:-]{1,128}$'),
  staff_operation_id uuid,
  actor_staff_id uuid,
  writer_ref text CONSTRAINT dig_attempt_writer_check CHECK (writer_ref IS NULL OR writer_ref ~ '^[A-Za-z0-9._:/-]{1,200}$'),
  checker_ref text CONSTRAINT dig_attempt_checker_check CHECK (checker_ref IS NULL OR checker_ref ~ '^[A-Za-z0-9._:/-]{1,200}$'),
  opened_xid xid8 NOT NULL DEFAULT pg_catalog.pg_current_xact_id(),
  opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT dig_attempt_pkey PRIMARY KEY (dig_run_id, attempt),
  CONSTRAINT dig_attempt_who CHECK ((opened_by = 'SWEEP') = (release_key IS NOT NULL) AND (opened_by = 'STAFF') = (staff_operation_id IS NOT NULL)
    AND (opened_by = 'STAFF') = (actor_staff_id IS NOT NULL) AND (opened_by = 'STAFF' OR (writer_ref IS NULL AND checker_ref IS NULL)))
);
CREATE INDEX IF NOT EXISTS dig_attempt_owner ON identity.dig_attempt (owner_ref);
CREATE UNIQUE INDEX IF NOT EXISTS dig_attempt_staff_operation ON identity.dig_attempt (staff_operation_id) WHERE staff_operation_id IS NOT NULL;
SELECT core.install_truncate_guard('identity.dig_attempt');

CREATE TABLE IF NOT EXISTS identity.dig_attempt_end (
  dig_run_id uuid NOT NULL,
  attempt smallint NOT NULL,
  outcome text NOT NULL CONSTRAINT dig_attempt_end_outcome_check CHECK (outcome IN ('FINISHED','FAILED')),
  ended_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT dig_attempt_end_pkey PRIMARY KEY (dig_run_id, attempt),
  CONSTRAINT dig_attempt_end_attempt_fk FOREIGN KEY (dig_run_id, attempt) REFERENCES identity.dig_attempt(dig_run_id, attempt) ON DELETE CASCADE
);
SELECT core.install_truncate_guard('identity.dig_attempt_end');

-- Rows never change; they go only with their contribution or their account (the cascades).
DROP TRIGGER IF EXISTS reject_update ON identity.dig_attempt;
CREATE TRIGGER reject_update BEFORE UPDATE ON identity.dig_attempt FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();
DROP TRIGGER IF EXISTS reject_update ON identity.dig_attempt_end;
CREATE TRIGGER reject_update BEFORE UPDATE ON identity.dig_attempt_end FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

-- 3. The contribution guard (0137, as 0171 patched it) ----------------------------------------------------------------------------
-- One more change a contribution row allows: UNAVAILABLE back to unsettled, its check reference and time with it, only in the
-- transaction that opened a CONTRIBUTION attempt for that dig (identity.open_dig_attempt). Everything else is 0137's, word for word.
CREATE OR REPLACE FUNCTION identity.guard_public_debate_record() RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog
AS $$
DECLARE
  v_kind text := COALESCE(TG_ARGV[0], '');
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old := pg_catalog.to_jsonb(OLD);
    v_new := pg_catalog.to_jsonb(NEW);
    IF v_kind = 'contribution' THEN
      IF (v_old->>'outcome') IS NULL AND (v_new->>'outcome') IS NOT NULL
        AND (v_new - 'outcome' - 'check_ref' - 'checked_at') = (v_old - 'outcome' - 'check_ref' - 'checked_at') THEN
        RETURN NEW;
      END IF;
      -- 0196: reopened for a later attempt, in the very transaction that opened it.
      IF (v_old->>'outcome') = 'UNAVAILABLE' AND (v_new->>'outcome') IS NULL AND (v_new->>'check_ref') IS NULL AND (v_new->>'checked_at') IS NULL
        AND (v_new - 'outcome' - 'check_ref' - 'checked_at') = (v_old - 'outcome' - 'check_ref' - 'checked_at')
        AND EXISTS (SELECT 1 FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = (v_old->>'dig_run_id')::uuid
          AND opened.step = 'CONTRIBUTION' AND opened.opened_xid = pg_catalog.pg_current_xact_id()) THEN
        RETURN NEW;
      END IF;
    END IF;
    IF v_kind IN ('contribution','writer') AND (v_new->>'owner_ref') IS NULL
      AND (v_new - 'owner_ref') = (v_old - 'owner_ref') THEN
      RETURN NEW;
    END IF;
    IF v_kind = 'free' AND (v_old->>'outcome') IS NULL AND (v_new->>'outcome') IS NOT NULL
      AND (v_new - 'outcome' - 'publication_ref' - 'decided_at') = (v_old - 'outcome' - 'publication_ref' - 'decided_at') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PUBLIC_DEBATE_APPEND_ONLY';
  END IF;
  IF identity.forget_scope_open('public_debate')
    OR (v_kind = 'writer' AND NOT EXISTS (SELECT 1 FROM identity.investigation_closing AS closing
      WHERE closing.investigation_id = (pg_catalog.to_jsonb(OLD)->>'investigation_id')::uuid
        AND closing.report_version = (pg_catalog.to_jsonb(OLD)->>'report_version')::integer))
    OR (v_kind IN ('free','charge') AND NOT EXISTS (SELECT 1 FROM identity."user" AS identity_user
      WHERE identity_user.owner_ref = (pg_catalog.to_jsonb(OLD)->>'owner_ref')::uuid)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PUBLIC_DEBATE_APPEND_ONLY';
END;
$$;

-- 4. The line rule (0138) ----------------------------------------------------------------------------------------------------------
-- 0138's, with one change: a public dig's turn holds the line only while it is the dig's newest attempt at that step.
CREATE OR REPLACE FUNCTION identity.path_line_entries(p_parent_run_id uuid, p_position_ref text)
RETURNS TABLE (source text, entry_id uuid, run_id uuid, position_ref text, taken_at timestamptz, state text, changed boolean,
  held boolean, hidden boolean)
LANGUAGE sql
STABLE
SET search_path=pg_catalog
AS $$
  SELECT 'PATH_REWRITE'::text, rewrite.rewrite_id, turn.run_id, turn.position_ref, turn.taken_at, COALESCE(rewrite.outcome, 'WRITING'),
    NULL::boolean, false, false
  FROM identity.path_rewrite_turn AS turn LEFT JOIN identity.path_rewrite AS rewrite ON rewrite.run_id = turn.run_id
  WHERE turn.parent_run_id = p_parent_run_id AND (p_position_ref IS NULL OR turn.position_ref = p_position_ref)
  UNION ALL
  SELECT 'PATH_UPDATE'::text, turn.update_id, turn.run_id, turn.position_ref, turn.taken_at, COALESCE(path_update.outcome, 'WRITING'),
    path_update.changed,
    turn.kind = 'PUBLIC_DIG' AND EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
      WHERE contribution.dig_run_id = turn.run_id AND contribution.outcome IS NULL)
      AND NOT EXISTS (SELECT 1 FROM identity.path_update_turn AS later
        WHERE later.run_id = turn.run_id AND later.climb_step = turn.climb_step AND later.attempt > turn.attempt),
    turn.kind = 'PUBLIC_DIG' AND NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
      WHERE contribution.dig_run_id = turn.run_id AND contribution.outcome = 'ALLOWED')
  FROM identity.path_update_turn AS turn LEFT JOIN identity.path_update AS path_update ON path_update.update_id = turn.update_id
  WHERE turn.parent_run_id = p_parent_run_id AND (p_position_ref IS NULL OR turn.position_ref = p_position_ref)
$$;

-- 5. The passed checks (0147) -----------------------------------------------------------------------------------------------------
-- 0147's, with two changes: the dig's newest step-0 row only (an earlier attempt's FAILED row has no text), and the time the
-- publication check's give-up counts from is the newest attempt's opening when that is later than the check.
CREATE OR REPLACE FUNCTION identity.read_public_checks_passed(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_TREE_LIST_INVALID'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('dig_run_id', waiting.dig_run_id, 'publication_ref', waiting.publication_ref,
      'update_id', waiting.update_id, 'position_ref', waiting.position_ref, 'content', waiting.content_ciphertext, 'recorded_at', waiting.recorded_at)
      ORDER BY waiting.recorded_at, waiting.dig_run_id)
    FROM (SELECT contribution.dig_run_id, contribution.publication_ref, path_update.update_id, contribution.position_ref, path_update.content_ciphertext,
        GREATEST(passed.recorded_at, COALESCE((SELECT max(opened.opened_at) FROM identity.dig_attempt AS opened
          WHERE opened.dig_run_id = passed.dig_run_id), passed.recorded_at)) AS recorded_at
      FROM identity.public_contribution_check AS passed
        JOIN identity.public_contribution AS contribution ON contribution.dig_run_id = passed.dig_run_id
        JOIN identity.path_update_turn AS turn ON turn.run_id = passed.dig_run_id AND turn.kind = 'PUBLIC_DIG'
        JOIN identity.path_update AS path_update ON path_update.update_id = turn.update_id
      WHERE contribution.outcome IS NULL AND identity.web_evidence_run_owner(passed.dig_run_id) IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM identity.path_update_turn AS later
          WHERE later.run_id = turn.run_id AND later.climb_step = turn.climb_step AND later.attempt > turn.attempt)
      ORDER BY passed.recorded_at, passed.dig_run_id LIMIT p_limit) AS waiting), '[]'::jsonb);
END;
$$;

-- 6. The passage rule (0139, as 0149 restated it) ---------------------------------------------------------------------------------
-- 0149's rule, with "or settled UNAVAILABLE in the last 14 days with fewer than three attempts, its rewrite begun" beside "unsettled": the
-- release sweep or the Owner may still open another attempt, which writes from the passages (a dig that never reached its rewrite, a
-- copy of the page missing, has nothing another attempt could write). A dig whose own debate failed, one whose
-- write-back succeeded (ALLOWED or REFUSED) and one past its last attempt or its 14 days hold nothing, as before.
CREATE OR REPLACE FUNCTION identity.debate_nothing_runs(p_run_id uuid) RETURNS boolean
LANGUAGE sql
STABLE
SET search_path=pg_catalog
AS $$
  SELECT work.items > 0 AND NOT work.open
    AND COALESCE((SELECT event.kind FROM identity.run_pause_event AS event WHERE event.run_id = p_run_id
      ORDER BY event.event_no DESC LIMIT 1), 'NONE') <> 'PAUSED'
    AND NOT EXISTS (SELECT 1 FROM identity.web_researched AS chosen WHERE chosen.run_id = p_run_id AND chosen.outcome IS NULL)
    AND (work.failed OR NOT (
      (EXISTS (SELECT 1 FROM identity.dig_pick_set AS pick_set WHERE pick_set.run_id = p_run_id AND pick_set.position_ref IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM identity.path_rewrite AS rewrite WHERE rewrite.run_id = p_run_id))
      OR (EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id
          AND contribution.position_ref IS NOT NULL AND contribution.outcome IS NULL)
        AND NOT EXISTS (SELECT 1 FROM identity.path_update AS path_update WHERE path_update.run_id = p_run_id
          AND path_update.parent_run_id = (SELECT contribution.parent_run_id FROM identity.public_contribution AS contribution
            WHERE contribution.dig_run_id = p_run_id)
          AND path_update.outcome <> 'FAILED'))
      OR (EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id
          AND contribution.position_ref IS NOT NULL AND contribution.outcome = 'UNAVAILABLE'
          AND contribution.checked_at > clock_timestamp() - interval '14 days'
          AND (SELECT count(*) FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = p_run_id) < 2)
        AND EXISTS (SELECT 1 FROM identity.path_update_turn AS turn WHERE turn.run_id = p_run_id AND turn.climb_step = 0))))
  FROM (SELECT count(item.work_item_id) AS items, COALESCE(bool_or(item.state = 'FAILED'), false) AS failed,
      COALESCE(bool_or(item.state IN ('READY','CLAIMED')), false) AS open
    FROM core.work_item AS item WHERE item.run_id = p_run_id) AS work
$$;

-- 7. The runner's functions -----------------------------------------------------------------------------------------------------
-- A later attempt's turn: 0150's identity.take_public_path_turn, for attempt 2 or 3 of a dig whose attempt row is there. The turn is
-- taken at the end of the path's line (the line orders by the time a turn was taken). TAKEN, ALREADY, CONFLICT, NOT_LIVE, NOT_A_DIG,
-- NO_CAUSE, NO_ATTEMPT.
CREATE OR REPLACE FUNCTION identity.take_public_path_turn_attempt(p_update_id uuid, p_run_id uuid, p_parent_run_id uuid, p_position_ref text,
  p_kind text, p_climb_step smallint, p_cause_kind text, p_cause_id uuid, p_attempt smallint) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_owner uuid;
  v_dig identity.public_contribution%ROWTYPE;
  v_turn identity.path_update_turn%ROWTYPE;
BEGIN
  IF p_update_id IS NULL OR p_run_id IS NULL OR p_parent_run_id IS NULL OR p_run_id = p_parent_run_id
    OR p_position_ref IS NULL OR p_position_ref !~ '^[\x21\x23-\x5b\x5d-\x7e]{1,150}$'
    OR p_kind IS NULL OR p_kind NOT IN ('CLIMB','PUBLIC_DIG') OR p_climb_step IS NULL OR p_climb_step NOT BETWEEN 0 AND 10
    OR p_cause_kind IS NULL OR p_cause_kind NOT IN ('PATH_UPDATE','DIG_SETTLED')
    OR (p_kind = 'PUBLIC_DIG') <> (p_climb_step = 0) OR (p_kind = 'PUBLIC_DIG') <> (p_cause_kind = 'DIG_SETTLED')
    OR (p_cause_kind = 'DIG_SETTLED') <> (p_cause_id IS NULL) OR p_attempt IS NULL OR p_attempt NOT BETWEEN 2 AND 3 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PATH_UPDATE_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || LEAST(p_run_id, p_parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || GREATEST(p_run_id, p_parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:path-rewrite:' || p_parent_run_id::text || ':' || p_position_ref, 0));
  v_owner := identity.web_evidence_run_owner(p_run_id);
  IF v_owner IS NULL THEN RETURN 'NOT_LIVE'; END IF;
  IF NOT EXISTS (SELECT 1 FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = p_run_id AND opened.attempt = p_attempt) THEN RETURN 'NO_ATTEMPT'; END IF;
  SELECT * INTO v_turn FROM identity.path_update_turn AS turn
  WHERE turn.update_id = p_update_id OR (turn.run_id = p_run_id AND turn.climb_step = p_climb_step AND turn.attempt = p_attempt);
  IF FOUND THEN
    IF v_turn.update_id = p_update_id AND v_turn.run_id = p_run_id AND v_turn.parent_run_id = p_parent_run_id
      AND v_turn.position_ref = p_position_ref AND v_turn.climb_step = p_climb_step AND v_turn.attempt = p_attempt THEN
      RETURN 'ALREADY';
    END IF;
    RETURN 'CONFLICT';
  END IF;
  SELECT * INTO v_dig FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id AND contribution.owner_ref = v_owner;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  IF identity.public_review_dig_out(p_run_id) THEN RETURN 'NOT_A_DIG'; END IF;
  IF p_kind = 'PUBLIC_DIG' THEN
    IF p_parent_run_id <> v_dig.parent_run_id OR v_dig.position_ref IS DISTINCT FROM p_position_ref THEN RETURN 'NOT_A_DIG'; END IF;
  ELSE
    IF v_dig.outcome IS DISTINCT FROM 'ALLOWED' THEN RETURN 'NO_CAUSE'; END IF;
    IF p_parent_run_id <> v_dig.root_run_id AND NOT EXISTS (SELECT 1 FROM identity.public_contribution AS parent
        WHERE parent.dig_run_id = p_parent_run_id AND parent.publication_ref = v_dig.publication_ref AND parent.outcome = 'ALLOWED') THEN
      RETURN 'NOT_A_DIG';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM identity.path_update AS below WHERE below.update_id = p_cause_id AND below.run_id = p_run_id AND below.changed) THEN
      RETURN 'NO_CAUSE';
    END IF;
  END IF;
  INSERT INTO identity.path_update_turn (update_id, run_id, owner_ref, parent_run_id, position_ref, kind, climb_step, cause_kind, cause_id, attempt)
  VALUES (p_update_id, p_run_id, v_owner, p_parent_run_id, p_position_ref, p_kind, p_climb_step, p_cause_kind, p_cause_id, p_attempt);
  RETURN 'TAKEN';
END;
$$;

-- Opens the next attempt of a public dig's last step, at most the third: {outcome, attempt}. OPENED; ALREADY (the release sweep has
-- opened one for this dig under this release already: never twice, so never a loop); NOT_FOUND; NO_ATTEMPT_LEFT; NOT_FAILED (the
-- step is not ended in a failure: a CONTRIBUTION attempt needs the contribution settled UNAVAILABLE, a CLIMB attempt an allowed one
-- with no CLIMB attempt still open). A CONTRIBUTION attempt puts the contribution back to unsettled in the same transaction.
CREATE OR REPLACE FUNCTION identity.open_dig_attempt(p_run_id uuid, p_step text, p_opened_by text, p_release_key text,
  p_staff_operation_id uuid, p_actor_staff_id uuid, p_writer_ref text, p_checker_ref text) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_dig identity.public_contribution%ROWTYPE;
  v_next smallint;
BEGIN
  IF p_run_id IS NULL OR p_step IS NULL OR p_step NOT IN ('CONTRIBUTION','CLIMB') OR p_opened_by IS NULL OR p_opened_by NOT IN ('SWEEP','STAFF')
    OR (p_opened_by = 'SWEEP') <> (p_release_key IS NOT NULL) OR (p_opened_by = 'STAFF') <> (p_staff_operation_id IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_ATTEMPT_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-attempt:' || p_run_id::text, 0));
  SELECT * INTO v_dig FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id FOR UPDATE;
  IF NOT FOUND OR v_dig.owner_ref IS NULL OR identity.web_evidence_run_owner(p_run_id) IS NULL THEN
    RETURN jsonb_build_object('outcome', 'NOT_FOUND', 'attempt', NULL);
  END IF;
  IF p_opened_by = 'STAFF' AND EXISTS (SELECT 1 FROM identity.dig_attempt AS opened WHERE opened.staff_operation_id = p_staff_operation_id) THEN
    RETURN jsonb_build_object('outcome', 'ALREADY', 'attempt', (SELECT opened.attempt FROM identity.dig_attempt AS opened WHERE opened.staff_operation_id = p_staff_operation_id));
  END IF;
  IF p_opened_by = 'SWEEP' AND EXISTS (SELECT 1 FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = p_run_id AND opened.release_key = p_release_key) THEN
    RETURN jsonb_build_object('outcome', 'ALREADY', 'attempt', NULL);
  END IF;
  SELECT COALESCE(max(opened.attempt), 1) + 1 INTO v_next FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = p_run_id;
  IF v_next > 3 THEN RETURN jsonb_build_object('outcome', 'NO_ATTEMPT_LEFT', 'attempt', NULL); END IF;
  IF p_step = 'CONTRIBUTION' AND v_dig.outcome IS DISTINCT FROM 'UNAVAILABLE' THEN RETURN jsonb_build_object('outcome', 'NOT_FAILED', 'attempt', NULL); END IF;
  IF p_step = 'CLIMB' AND (v_dig.outcome IS DISTINCT FROM 'ALLOWED' OR EXISTS (SELECT 1 FROM identity.dig_attempt AS opened
      WHERE opened.dig_run_id = p_run_id AND opened.step = 'CLIMB'
        AND NOT EXISTS (SELECT 1 FROM identity.dig_attempt_end AS ended WHERE ended.dig_run_id = opened.dig_run_id AND ended.attempt = opened.attempt))) THEN
    RETURN jsonb_build_object('outcome', 'NOT_FAILED', 'attempt', NULL);
  END IF;
  IF identity.public_review_dig_out(p_run_id) THEN RETURN jsonb_build_object('outcome', 'NOT_FOUND', 'attempt', NULL); END IF;
  INSERT INTO identity.dig_attempt (dig_run_id, attempt, owner_ref, step, opened_by, release_key, staff_operation_id, actor_staff_id, writer_ref, checker_ref)
  VALUES (p_run_id, v_next, v_dig.owner_ref, p_step, p_opened_by, p_release_key, p_staff_operation_id, p_actor_staff_id,
    CASE WHEN p_opened_by = 'STAFF' THEN p_writer_ref END, CASE WHEN p_opened_by = 'STAFF' THEN p_checker_ref END);
  IF p_step = 'CONTRIBUTION' THEN
    UPDATE identity.public_contribution SET outcome = NULL, check_ref = NULL, checked_at = NULL WHERE dig_run_id = p_run_id;
  END IF;
  RETURN jsonb_build_object('outcome', 'OPENED', 'attempt', v_next);
END;
$$;

-- A dig's later attempts, oldest first: [{attempt, step, opened_by, release_key, writer_ref, checker_ref, opened_at, ended_at, end_outcome}].
-- On a request login only the account's own dig's (0171's identity.request_owner_matches; its answer's line reads them); [] otherwise.
CREATE OR REPLACE FUNCTION identity.read_dig_attempts(p_run_id uuid) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT CASE WHEN NOT COALESCE(identity.request_owner_matches(identity.web_evidence_run_owner(p_run_id)), false) THEN '[]'::jsonb ELSE COALESCE(jsonb_agg(jsonb_build_object('attempt', opened.attempt, 'step', opened.step, 'opened_by', opened.opened_by,
      'release_key', opened.release_key, 'writer_ref', opened.writer_ref, 'checker_ref', opened.checker_ref, 'opened_at', opened.opened_at,
      'ended_at', ended.ended_at, 'end_outcome', ended.outcome) ORDER BY opened.attempt), '[]'::jsonb) END
  FROM identity.dig_attempt AS opened
    LEFT JOIN identity.dig_attempt_end AS ended ON ended.dig_run_id = opened.dig_run_id AND ended.attempt = opened.attempt
  WHERE opened.dig_run_id = p_run_id
$$;

-- The runner's mark that a CLIMB attempt ended: RECORDED, ALREADY, NOT_FOUND.
CREATE OR REPLACE FUNCTION identity.record_dig_attempt_end(p_run_id uuid, p_attempt smallint, p_outcome text) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_run_id IS NULL OR p_attempt IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('FINISHED','FAILED') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_ATTEMPT_INVALID';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = p_run_id AND opened.attempt = p_attempt) THEN RETURN 'NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM identity.dig_attempt_end AS ended WHERE ended.dig_run_id = p_run_id AND ended.attempt = p_attempt) THEN RETURN 'ALREADY'; END IF;
  INSERT INTO identity.dig_attempt_end (dig_run_id, attempt, outcome) VALUES (p_run_id, p_attempt, p_outcome);
  RETURN 'RECORDED';
END;
$$;

-- What the release sweep may try again, oldest failure first, codes and ids only: public digs whose last step ended in a failure
-- since p_since, with an attempt left: a contribution settled UNAVAILABLE ({kind: CONTRIBUTION}), or an allowed one whose climb or
-- main answer has a FAILED row and no CLIMB attempt open ({kind: CLIMB}). Each with the newest step-0 row's failure code, whether
-- its own debate failed, how many attempts it had, and whether one was opened under p_release_key.
CREATE OR REPLACE FUNCTION identity.read_dig_attempt_candidates(p_since timestamptz, p_release_key text, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_since IS NULL OR p_release_key IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_ATTEMPT_LIST_INVALID';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('dig_run_id', listed.dig_run_id, 'kind', listed.kind, 'failed_at', listed.failed_at,
      'failure_code', listed.failure_code, 'debate_failed', listed.debate_failed, 'attempts', listed.attempts, 'this_release', listed.this_release)
      ORDER BY listed.failed_at, listed.dig_run_id)
    FROM (SELECT contribution.dig_run_id,
        CASE WHEN contribution.outcome = 'UNAVAILABLE' THEN 'CONTRIBUTION' ELSE 'CLIMB' END AS kind,
        CASE WHEN contribution.outcome = 'UNAVAILABLE' THEN contribution.checked_at
          ELSE GREATEST((SELECT max(failed.recorded_at) FROM identity.path_update AS failed WHERE failed.run_id = contribution.dig_run_id AND failed.outcome = 'FAILED'),
            (SELECT max(main.recorded_at) FROM identity.main_answer_update AS main WHERE main.trigger_run_id = contribution.dig_run_id AND main.outcome = 'FAILED'),
            (SELECT max(gone.recorded_at) FROM identity.public_answer_update AS gone WHERE gone.run_id = contribution.dig_run_id AND gone.outcome = 'FAILED')) END AS failed_at,
        (SELECT own.failure_code FROM identity.path_update_turn AS turn JOIN identity.path_update AS own ON own.update_id = turn.update_id
          WHERE turn.run_id = contribution.dig_run_id AND turn.climb_step = 0 ORDER BY turn.attempt DESC LIMIT 1) AS failure_code,
        EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = contribution.dig_run_id AND work.state = 'FAILED') AS debate_failed,
        1 + (SELECT count(*) FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = contribution.dig_run_id) AS attempts,
        EXISTS (SELECT 1 FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = contribution.dig_run_id AND opened.release_key = p_release_key) AS this_release
      FROM identity.public_contribution AS contribution
      WHERE identity.web_evidence_run_owner(contribution.dig_run_id) IS NOT NULL AND contribution.position_ref IS NOT NULL
        AND ((contribution.outcome = 'UNAVAILABLE' AND contribution.checked_at >= p_since
            AND EXISTS (SELECT 1 FROM identity.path_update_turn AS turn WHERE turn.run_id = contribution.dig_run_id AND turn.climb_step = 0))
          OR (contribution.outcome = 'ALLOWED' AND EXISTS (SELECT 1 FROM identity.public_climb_done AS done WHERE done.dig_run_id = contribution.dig_run_id)
            AND (EXISTS (SELECT 1 FROM identity.path_update_turn AS turn JOIN identity.path_update AS failed ON failed.update_id = turn.update_id
              WHERE turn.run_id = contribution.dig_run_id AND turn.kind = 'CLIMB' AND failed.outcome = 'FAILED' AND failed.recorded_at >= p_since
                AND NOT EXISTS (SELECT 1 FROM identity.path_update_turn AS later WHERE later.run_id = turn.run_id AND later.climb_step = turn.climb_step
                  AND later.attempt > turn.attempt))
              -- A main-answer version of this dig FAILED, and none of it written since.
              OR (EXISTS (SELECT 1 FROM identity.main_answer_update AS main WHERE main.trigger_run_id = contribution.dig_run_id AND main.outcome = 'FAILED' AND main.recorded_at >= p_since)
                AND NOT EXISTS (SELECT 1 FROM identity.main_answer_update AS main WHERE main.trigger_run_id = contribution.dig_run_id AND main.outcome <> 'FAILED'))
              OR (EXISTS (SELECT 1 FROM identity.public_answer_update AS gone WHERE gone.run_id = contribution.dig_run_id AND gone.outcome = 'FAILED' AND gone.recorded_at >= p_since)
                AND NOT EXISTS (SELECT 1 FROM identity.public_answer_update AS gone WHERE gone.run_id = contribution.dig_run_id AND gone.outcome <> 'FAILED')))
            AND NOT EXISTS (SELECT 1 FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = contribution.dig_run_id AND opened.step = 'CLIMB'
              AND NOT EXISTS (SELECT 1 FROM identity.dig_attempt_end AS ended WHERE ended.dig_run_id = opened.dig_run_id AND ended.attempt = opened.attempt))))
        AND (SELECT count(*) FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = contribution.dig_run_id) < 2
      ORDER BY 3, 1 LIMIT p_limit) AS listed), '[]'::jsonb);
END;
$$;

-- CLIMB attempts still open, oldest first: [{dig_run_id, attempt}].
CREATE OR REPLACE FUNCTION identity.read_open_climb_attempts(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_ATTEMPT_LIST_INVALID'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('dig_run_id', open_attempt.dig_run_id, 'attempt', open_attempt.attempt)
      ORDER BY open_attempt.opened_at, open_attempt.dig_run_id)
    FROM (SELECT opened.dig_run_id, opened.attempt, opened.opened_at FROM identity.dig_attempt AS opened
      WHERE opened.step = 'CLIMB' AND identity.web_evidence_run_owner(opened.dig_run_id) IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM identity.dig_attempt_end AS ended WHERE ended.dig_run_id = opened.dig_run_id AND ended.attempt = opened.attempt)
      ORDER BY opened.opened_at, opened.dig_run_id LIMIT p_limit) AS open_attempt), '[]'::jsonb);
END;
$$;

-- 8. The Team page's list and its one action (the Owner's) ---------------------------------------------------------------------------
-- The steps that ended in a failure or stand still, newest first, from the last p_days days: ids, codes, models and times only, never
-- the person's words. Per dig: its debate and publication, the digger's pseudonym (null once the name went), the contribution's state,
-- its step-0 rows (every attempt), its failed rows above, its failed main-answer versions, its later attempts, its last failed model
-- calls (the call site, the model asked, how the call ended, the stored reply's parse status and reference), what its calls were
-- charged by kind, and the models its debate's panel holds (the writer and checker the Owner may choose from).
CREATE OR REPLACE FUNCTION identity.failed_dig_steps(p_days integer, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 90 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_ATTEMPT_LIST_INVALID';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(row_json ORDER BY row_time DESC, dig_run_id) FROM (
    SELECT contribution.dig_run_id, GREATEST(contribution.contributed_at, COALESCE(contribution.checked_at, contribution.contributed_at)) AS row_time,
      jsonb_build_object(
        'dig_run_id', contribution.dig_run_id, 'debate_run_id', contribution.parent_run_id, 'publication_ref', contribution.publication_ref,
        'position_ref', contribution.position_ref, 'pseudonym', identity_user.pseudonym, 'contributed_at', contribution.contributed_at,
        'outcome', contribution.outcome, 'checked_at', contribution.checked_at,
        'levels', COALESCE((SELECT jsonb_agg(jsonb_build_object('update_id', turn.update_id, 'step', turn.climb_step, 'attempt', turn.attempt,
            'taken_at', turn.taken_at, 'outcome', COALESCE(row_written.outcome, 'WRITING'), 'failure_code', row_written.failure_code,
            'recorded_at', row_written.recorded_at, 'rounds', row_written.rounds,
            'writer', row_written.writer_lineage->>'provider_ref', 'checker', row_written.checker_lineage->>'provider_ref')
            ORDER BY turn.climb_step, turn.attempt)
          FROM identity.path_update_turn AS turn LEFT JOIN identity.path_update AS row_written ON row_written.update_id = turn.update_id
          WHERE turn.run_id = contribution.dig_run_id), '[]'::jsonb),
        'answers', COALESCE((SELECT jsonb_agg(jsonb_build_object('update_id', answer.update_id, 'outcome', answer.outcome, 'failure_code', answer.failure_code,
            'recorded_at', answer.recorded_at) ORDER BY answer.recorded_at)
          FROM (SELECT main.update_id, main.outcome, main.failure_code, main.recorded_at FROM identity.main_answer_update AS main WHERE main.trigger_run_id = contribution.dig_run_id
            UNION ALL SELECT gone.update_id, gone.outcome, gone.failure_code, gone.recorded_at FROM identity.public_answer_update AS gone WHERE gone.run_id = contribution.dig_run_id) AS answer), '[]'::jsonb),
        'attempts', COALESCE((SELECT jsonb_agg(jsonb_build_object('attempt', opened.attempt, 'step', opened.step, 'opened_by', opened.opened_by,
            'release_key', opened.release_key, 'writer_ref', opened.writer_ref, 'checker_ref', opened.checker_ref, 'opened_at', opened.opened_at,
            'ended_at', ended.ended_at, 'end_outcome', ended.outcome) ORDER BY opened.attempt)
          FROM identity.dig_attempt AS opened LEFT JOIN identity.dig_attempt_end AS ended ON ended.dig_run_id = opened.dig_run_id AND ended.attempt = opened.attempt
          WHERE opened.dig_run_id = contribution.dig_run_id), '[]'::jsonb),
        'failed_calls', COALESCE((SELECT jsonb_agg(jsonb_build_object('call_site_key', call.call_site_key, 'subject', call.subject_item_id, 'model', call.actor_ref,
            'outcome', call.outcome, 'finished_at', call.finished_at, 'reply_ref', call.raw_artifact_ref, 'parse_status', call.parse_status, 'maker', call.maker)
            ORDER BY call.sequence DESC)
          FROM (SELECT entry.sequence, entry.call_site_key, entry.subject_item_id, entry.actor_ref, entry.outcome, entry.finished_at, entry.raw_artifact_ref,
              artifact.parse_status, artifact.maker
            FROM ledger.ledger_entry AS entry LEFT JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref
            WHERE entry.run_id = contribution.dig_run_id AND entry.action_kind = 'MODEL_CALL' AND entry.outcome <> 'OK'
              AND (entry.call_site_key LIKE 'PATH_CLIMB:%' OR entry.call_site_key LIKE 'ANSWER_UPDATE:%' OR entry.call_site_key LIKE 'CONTRIBUTION_CHECK:%')
            ORDER BY entry.sequence DESC LIMIT 12) AS call), '[]'::jsonb),
        'charged', COALESCE((SELECT jsonb_object_agg(spent.spend_source, spent.total) FROM (SELECT spend.spend_source, sum(spend.charge_micros)::bigint AS total
            FROM ledger.model_spend AS spend WHERE spend.run_id = contribution.dig_run_id
              AND spend.spend_source IN ('PATH_CLIMB','ANSWER_UPDATE','CONTRIBUTION_CHECK') GROUP BY spend.spend_source) AS spent), '{}'::jsonb),
        'panel', COALESCE((SELECT jsonb_agg(member->>'provider_ref' ORDER BY ordinal) FROM core.run AS run,
            jsonb_array_elements(run.discovered_panel) WITH ORDINALITY AS panel(member, ordinal) WHERE run.run_id = contribution.dig_run_id), '[]'::jsonb)
      ) AS row_json
    FROM identity.public_contribution AS contribution
      LEFT JOIN identity."user" AS identity_user ON identity_user.owner_ref = contribution.owner_ref
    WHERE contribution.contributed_at > clock_timestamp() - pg_catalog.make_interval(days => p_days) AND contribution.position_ref IS NOT NULL
      AND (contribution.outcome = 'UNAVAILABLE'
        OR (contribution.outcome IS NULL AND contribution.contributed_at < clock_timestamp() - interval '20 minutes'
          AND NOT EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = contribution.dig_run_id AND work.state NOT IN ('DONE','FAILED')))
        OR EXISTS (SELECT 1 FROM identity.path_update AS failed WHERE failed.run_id = contribution.dig_run_id AND failed.outcome = 'FAILED')
        OR EXISTS (SELECT 1 FROM identity.main_answer_update AS main WHERE main.trigger_run_id = contribution.dig_run_id AND main.outcome = 'FAILED')
        OR EXISTS (SELECT 1 FROM identity.public_answer_update AS gone WHERE gone.run_id = contribution.dig_run_id AND gone.outcome = 'FAILED'))
    ORDER BY 2 DESC, 1 LIMIT p_limit) AS listed), '[]'::jsonb);
END;
$$;

-- The Owner's two doors, on the API's billing role as 0186's and 0188's are: TEAM_GRANT (the Owner's alone) asked before anything
-- is read or written, and again at the end. The retry opens the attempt the dig's last step needs, only with the team tools unlocked
-- (the API hands the independent alert): its audit row is the existing one of a change made under TEAM_GRANT (GRANT) with the reason
-- SECURITY_RESPONSE and the reference "dig-retry:<attempt>", as 0188's decisions are, so the list of staff audit events stays the one
-- the release before knows. The attempt row itself names the operation and the Owner.
CREATE OR REPLACE FUNCTION staff.read_failed_dig_steps(p_context jsonb, p_token text, p_days integer, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_result jsonb;
BEGIN
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 v_result:=identity.failed_dig_steps(p_days,p_limit);
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION staff.open_dig_retry(p_context jsonb, p_token text, p_run_id uuid, p_step text, p_operation uuid,
  p_writer_ref text, p_checker_ref text, p_alert jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_staff uuid:=(p_context->>'staffId')::uuid; v_user uuid:=(p_context->>'userId')::uuid; v_opened jsonb; v_request jsonb;
BEGIN
 IF p_run_id IS NULL OR p_operation IS NULL OR p_step IS NULL OR p_step NOT IN ('CONTRIBUTION','CLIMB') THEN RAISE EXCEPTION 'DIG_RETRY_INVALID'; END IF;
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 -- A try changes what a person is charged for: it waits for the team tools, so each one has its audit row and its alert.
 IF p_alert IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='STAFF_ALERT_UNAVAILABLE'; END IF;
 v_opened:=identity.open_dig_attempt(p_run_id,p_step,'STAFF',NULL,p_operation,v_staff,p_writer_ref,p_checker_ref);
 IF v_opened->>'outcome'='OPENED' THEN
  v_request:=jsonb_build_array(v_staff,p_run_id,p_step,p_operation,p_writer_ref,p_checker_ref);
  PERFORM staff.record_mutation(p_operation,'GRANT',v_staff,v_staff,
   jsonb_build_object('code','SECURITY_RESPONSE','ticketRef','dig-retry:'||(v_opened->>'attempt')),v_user,p_alert,v_request);
 END IF;
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 RETURN v_opened;
END $$;

-- 8b. The account's export ------------------------------------------------------------------------------------------------------
-- The later attempts of the account's own digs, for account.json, behind 0128's lease gate as 0194's reader: which dig, which step,
-- the attempt's number, who opened it as a word (SITE: the sweep after a release; STAFF: the team), when it opened, and when and how
-- it ended. Never which staff member, which release, the staff operation or the models. A CLIMB attempt's end is its dig_attempt_end
-- row. A CONTRIBUTION attempt ends when its contribution settles again, so only the newest one has an end time: ALLOWED or
-- REFUSED is FINISHED, UNAVAILABLE is FAILED. An earlier CONTRIBUTION attempt was followed by another, so it FAILED; the time it
-- ended was overwritten by the next settle and is not kept. An attempt still running has no end and no outcome.
CREATE OR REPLACE FUNCTION identity.read_data_export_dig_attempts(p_export_id uuid, p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_user uuid;
  v_owner_ref uuid;
BEGIN
  v_user := identity.data_export_lease_user(p_export_id, p_worker);
  SELECT identity_user.owner_ref INTO v_owner_ref FROM identity."user" AS identity_user WHERE identity_user.user_id = v_user;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('dig_run_id', opened.dig_run_id, 'step', opened.step,
        'attempt', opened.attempt, 'opened_by', CASE opened.opened_by WHEN 'STAFF' THEN 'STAFF' ELSE 'SITE' END, 'opened_at', opened.opened_at,
        'ended_at', CASE WHEN opened.step = 'CLIMB' THEN ended.ended_at
          WHEN newer.attempt IS NULL AND contribution.outcome IS NOT NULL THEN contribution.checked_at END,
        'outcome', CASE WHEN opened.step = 'CLIMB' THEN ended.outcome WHEN newer.attempt IS NOT NULL THEN 'FAILED'
          WHEN contribution.outcome = 'UNAVAILABLE' THEN 'FAILED' WHEN contribution.outcome IS NOT NULL THEN 'FINISHED' END)
      ORDER BY opened.opened_at, opened.dig_run_id, opened.attempt)
    FROM identity.dig_attempt AS opened
    LEFT JOIN identity.dig_attempt_end AS ended ON ended.dig_run_id = opened.dig_run_id AND ended.attempt = opened.attempt
    LEFT JOIN identity.public_contribution AS contribution ON contribution.dig_run_id = opened.dig_run_id
    LEFT JOIN LATERAL (SELECT later.attempt FROM identity.dig_attempt AS later WHERE later.dig_run_id = opened.dig_run_id
        AND later.step = 'CONTRIBUTION' AND later.attempt > opened.attempt LIMIT 1) AS newer ON opened.step = 'CONTRIBUTION'
    WHERE opened.owner_ref = v_owner_ref), '[]'::jsonb);
END
$$;

-- 9. Owners and the exact grants ----------------------------------------------------------------------------------------------------
-- The two tables and the identity functions keep the migration's owner, as 0147's do; the Owner's two doors are the staff owner's, as
-- 0186's are, and that owner may call the two identity functions they call. No login may read or write a table.
-- n1: reviewed gives only the new functions their owner and their grants; touches no earlier object
ALTER FUNCTION staff.read_failed_dig_steps(jsonb,text,integer,integer) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.open_dig_retry(jsonb,text,uuid,text,uuid,text,text,jsonb) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON identity.dig_attempt, identity.dig_attempt_end
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
REVOKE ALL ON FUNCTION identity.take_public_path_turn_attempt(uuid,uuid,uuid,text,text,smallint,text,uuid,smallint),
  identity.open_dig_attempt(uuid,text,text,text,uuid,uuid,text,text), identity.read_dig_attempts(uuid), identity.record_dig_attempt_end(uuid,smallint,text),
  identity.read_dig_attempt_candidates(timestamptz,text,integer), identity.read_open_climb_attempts(integer), identity.failed_dig_steps(integer,integer),
  staff.read_failed_dig_steps(jsonb,text,integer,integer), staff.open_dig_retry(jsonb,text,uuid,text,uuid,text,text,jsonb),
  identity.read_data_export_dig_attempts(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION identity.take_public_path_turn_attempt(uuid,uuid,uuid,text,text,smallint,text,uuid,smallint) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.open_dig_attempt(uuid,text,text,text,uuid,uuid,text,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_dig_attempts(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_dig_attempts(uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.record_dig_attempt_end(uuid,smallint,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_dig_attempt_candidates(timestamptz,text,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_open_climb_attempts(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.open_dig_attempt(uuid,text,text,text,uuid,uuid,text,text) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.failed_dig_steps(integer,integer) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION staff.read_failed_dig_steps(jsonb,text,integer,integer) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.open_dig_retry(jsonb,text,uuid,text,uuid,text,text,jsonb) TO debateai_billing_runtime;
-- The account's export, behind 0128's lease gate.
GRANT EXECUTE ON FUNCTION identity.read_data_export_dig_attempts(uuid,uuid) TO debateai_data_export_worker;

-- 10. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ---------------------------------------------------------------------
DO $dig_step_attempts_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.path_update_turn'::regclass AND k.conname = 'path_update_turn_once'
      AND pg_catalog.pg_get_constraintdef(k.oid) = 'UNIQUE (run_id, climb_step, attempt)') THEN
    RAISE EXCEPTION 'DIG_STEP_ATTEMPTS_0196_CONTRACT turn';
  END IF;
  FOREACH v_name IN ARRAY ARRAY['identity.dig_attempt', 'identity.dig_attempt_end'] LOOP
    IF pg_catalog.to_regclass(v_name) IS NULL
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_name) AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_name) AND t.tgname = 'reject_update' AND NOT t.tgisinternal) THEN
      RAISE EXCEPTION 'DIG_STEP_ATTEMPTS_0196_CONTRACT table %', v_name;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_table_privilege(v_role, v_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'DIG_STEP_ATTEMPTS_0196_CONTRACT table privilege % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['staff.read_failed_dig_steps(jsonb,text,integer,integer)', 'staff.open_dig_retry(jsonb,text,uuid,text,uuid,text,text,jsonb)'] LOOP
    IF pg_catalog.pg_get_userbyid((SELECT p.proowner FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name))) <> 'debateai_staff_security_owner'
      OR pg_catalog.has_function_privilege('debateai_runtime', v_name, 'EXECUTE')
      OR NOT pg_catalog.has_function_privilege('debateai_billing_runtime', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION 'DIG_STEP_ATTEMPTS_0196_CONTRACT door %', v_name;
    END IF;
  END LOOP;
  IF pg_catalog.has_function_privilege('debateai_billing_runtime', 'identity.failed_dig_steps(integer,integer)', 'EXECUTE')
    OR pg_catalog.has_function_privilege('debateai_billing_runtime', 'identity.open_dig_attempt(uuid,text,text,text,uuid,uuid,text,text)', 'EXECUTE')
    OR pg_catalog.has_function_privilege('debateai_runtime', 'identity.open_dig_attempt(uuid,text,text,text,uuid,uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'DIG_STEP_ATTEMPTS_0196_CONTRACT identity doors';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_function_privilege(v_role, 'identity.read_data_export_dig_attempts(uuid,uuid)', 'EXECUTE') THEN
      RAISE EXCEPTION 'DIG_STEP_ATTEMPTS_0196_CONTRACT export reader %', v_role;
    END IF;
  END LOOP;
  IF NOT pg_catalog.has_function_privilege('debateai_data_export_worker', 'identity.read_data_export_dig_attempts(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'DIG_STEP_ATTEMPTS_0196_CONTRACT export reader worker';
  END IF;
END
$dig_step_attempts_contract$;
