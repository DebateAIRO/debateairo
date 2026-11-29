-- 0197 · A private dig's rewrite gets another try (migrations/lineage/README.md "A private dig's rewrite gets another try (0197)").
--
-- Plain words. A dig on a person's own (private) debate ends in its rewrite of the path it dug: 0134's identity.path_rewrite, one row
-- per dig on the dig's turn in the path's line (identity.path_rewrite_turn). When that rewrite ended FAILED on our side, nothing could
-- ever write it again: the turn table took one turn per dig, the rewrite table one row per dig, and the rewrite's id was worked out
-- from the dig alone. 0196 gave a public dig's last step up to three attempts; this step gives a private dig's rewrite the same three,
-- counted and opened by the same rows:
--   identity.path_rewrite_turn.attempt  1 for every turn there is (the default), 2 or 3 for a later attempt's turn. A dig takes one turn
--                                       per attempt (the primary key is now (run_id, attempt)); a later attempt's turn is taken at the
--                                       END of the path's line, so it writes on the newest text and carries its own date. The earlier
--                                       attempt's turn and its FAILED row stay as history.
--   identity.path_rewrite.attempt       the attempt whose turn the row is on; one row per dig and attempt (path_rewrite_one_per_attempt).
--   identity.dig_attempt                0196's attempts, widened: a step REWRITE is a private dig's rewrite. The row's link to its dig is
--                                       kept by two generated columns, each an exact copy of dig_run_id for its kind and null otherwise:
--                                       contribution_run_id references the public contribution, rewrite_run_id (with the constant first
--                                       attempt) the private dig's first turn, both ON DELETE CASCADE, so an attempt goes with its dig as
--                                       before (and with the account, by owner_ref). A REWRITE attempt ends when its own turn's row is
--                                       stored, so dig_attempt_end is not written for it.
-- What changes in earlier functions, each so that the newest attempt is read as the dig's rewrite and an earlier one as history:
--   identity.read_path_rewrite_turn     the dig's newest turn, with its attempt and when it was taken.
--   identity.path_rewrite_entry_json    a turn and the row of that same attempt, with the attempt's number.
--   identity.path_rewrites_json         one entry per dig, its newest turn's; the dig's own entry says whether another attempt is open.
--   identity.path_line_entries          each rewrite turn with the row of its own attempt (0196's rule, otherwise word for word).
--   identity.read_unwritten_path_rewrites  each dig's newest turn without its row, and a dig whose opened attempt took no turn yet.
--   identity.debate_nothing_runs        a private dig keeps its passages while its newest turn has no row, or while its rewrite FAILED in
--                                       the last 14 days with an attempt left (0196's rule for public digs, otherwise word for word).
--   staff.read_failed_dig_steps         the public list and the private one, side by side.
--   staff.open_dig_retry                a REWRITE step opens a private dig's attempt.
--   identity.read_data_export_dig_attempts  a REWRITE attempt ends with its own turn's row.
-- New functions: identity.take_path_rewrite_turn_attempt, identity.record_path_rewrite_attempt, identity.open_private_dig_attempt,
-- identity.read_private_dig_attempt_candidates (the release sweep's list) and identity.failed_private_dig_steps (the Team page's list,
-- codes and ids only). No question, answer or path text is stored or returned.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
-- n1: keeps-verifier
--   drained         it swaps 0134's primary key on identity.path_rewrite_turn and its one-row-per-dig rule on identity.path_rewrite for
--                   ones over the attempt, drops 0196's reference from identity.dig_attempt to the contribution for two on generated
--                   columns, and redefines 0134's, 0135's, 0138's (as 0196 restated it), 0139's (as 0196 restated it) and 0196's
--                   functions in place; their postconditions digest them (amendsPostconditionsOf). It rides the same stop as 0196.
--                   Every function keeps its signature and its results for a dig with one attempt, so a release before it reads the same.
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule, as 0131 to 0147: no request role can SELECT the changed or new tables.
--
-- Replay-safe in the repository's form: ADD COLUMN IF NOT EXISTS, DROP/ADD CONSTRAINT by name, CREATE OR REPLACE FUNCTION.

-- 1. A private rewrite's attempt -------------------------------------------------------------------------------------------------
ALTER TABLE identity.path_rewrite_turn ADD COLUMN IF NOT EXISTS attempt smallint NOT NULL DEFAULT 1;
ALTER TABLE identity.path_rewrite_turn DROP CONSTRAINT IF EXISTS path_rewrite_turn_attempt_check;
ALTER TABLE identity.path_rewrite_turn ADD CONSTRAINT path_rewrite_turn_attempt_check CHECK (attempt BETWEEN 1 AND 3);
ALTER TABLE identity.path_rewrite_turn DROP CONSTRAINT IF EXISTS path_rewrite_turn_pkey;
ALTER TABLE identity.path_rewrite_turn ADD CONSTRAINT path_rewrite_turn_pkey PRIMARY KEY (run_id, attempt);
ALTER TABLE identity.path_rewrite ADD COLUMN IF NOT EXISTS attempt smallint NOT NULL DEFAULT 1;
ALTER TABLE identity.path_rewrite DROP CONSTRAINT IF EXISTS path_rewrite_attempt_check;
ALTER TABLE identity.path_rewrite ADD CONSTRAINT path_rewrite_attempt_check CHECK (attempt BETWEEN 1 AND 3);
ALTER TABLE identity.path_rewrite DROP CONSTRAINT IF EXISTS path_rewrite_one_per_dig;
ALTER TABLE identity.path_rewrite DROP CONSTRAINT IF EXISTS path_rewrite_one_per_attempt;
ALTER TABLE identity.path_rewrite ADD CONSTRAINT path_rewrite_one_per_attempt UNIQUE (run_id, attempt);

-- 2. 0196's attempts, for private digs too -----------------------------------------------------------------------------------------
ALTER TABLE identity.dig_attempt DROP CONSTRAINT IF EXISTS dig_attempt_step_check;
ALTER TABLE identity.dig_attempt ADD CONSTRAINT dig_attempt_step_check CHECK (step IN ('CONTRIBUTION','CLIMB','REWRITE'));
ALTER TABLE identity.dig_attempt DROP CONSTRAINT IF EXISTS dig_attempt_dig_run_id_fkey;
ALTER TABLE identity.dig_attempt ADD COLUMN IF NOT EXISTS contribution_run_id uuid
  GENERATED ALWAYS AS (CASE WHEN step <> 'REWRITE' THEN dig_run_id END) STORED;
ALTER TABLE identity.dig_attempt ADD COLUMN IF NOT EXISTS rewrite_run_id uuid
  GENERATED ALWAYS AS (CASE WHEN step = 'REWRITE' THEN dig_run_id END) STORED;
ALTER TABLE identity.dig_attempt ADD COLUMN IF NOT EXISTS rewrite_first_attempt smallint
  GENERATED ALWAYS AS (CASE WHEN step = 'REWRITE' THEN 1::smallint END) STORED;
ALTER TABLE identity.dig_attempt DROP CONSTRAINT IF EXISTS dig_attempt_contribution_fk;
ALTER TABLE identity.dig_attempt ADD CONSTRAINT dig_attempt_contribution_fk FOREIGN KEY (contribution_run_id)
  REFERENCES identity.public_contribution(dig_run_id) ON DELETE CASCADE;
ALTER TABLE identity.dig_attempt DROP CONSTRAINT IF EXISTS dig_attempt_rewrite_fk;
ALTER TABLE identity.dig_attempt ADD CONSTRAINT dig_attempt_rewrite_fk FOREIGN KEY (rewrite_run_id, rewrite_first_attempt)
  REFERENCES identity.path_rewrite_turn(run_id, attempt) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS dig_attempt_rewrite ON identity.dig_attempt (rewrite_run_id, rewrite_first_attempt) WHERE rewrite_run_id IS NOT NULL;

-- 3. The private readers of a dig's rewrite (0134) ---------------------------------------------------------------------------------
-- 0134's, with the attempt: the dig's newest turn, `attempt` and `taken_at` added; DONE once that attempt's row is stored; an earlier
-- turn of the path waits only while its own attempt's row is missing.
CREATE OR REPLACE FUNCTION identity.read_path_rewrite_turn(p_dig_run_id uuid) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_turn identity.path_rewrite_turn%ROWTYPE;
  v_waiting integer;
BEGIN
  SELECT * INTO v_turn FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_dig_run_id ORDER BY turn.attempt DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT count(*)::integer INTO v_waiting FROM identity.path_rewrite_turn AS turn
  WHERE turn.parent_run_id = v_turn.parent_run_id AND turn.position_ref = v_turn.position_ref AND turn.path_seq < v_turn.path_seq
    AND NOT EXISTS (SELECT 1 FROM identity.path_rewrite AS rewrite WHERE rewrite.run_id = turn.run_id AND rewrite.attempt = turn.attempt);
  RETURN jsonb_build_object('parent_run_id', v_turn.parent_run_id, 'position_ref', v_turn.position_ref,
    'path_seq', v_turn.path_seq, 'attempt', v_turn.attempt, 'taken_at', v_turn.taken_at,
    'state', CASE WHEN EXISTS (SELECT 1 FROM identity.path_rewrite AS rewrite WHERE rewrite.run_id = p_dig_run_id AND rewrite.attempt = v_turn.attempt) THEN 'DONE'
      WHEN v_waiting = 0 THEN 'FRONT' ELSE 'WAITING' END,
    'waiting_for', v_waiting,
    'base_rewrite_id', (SELECT rewrite.rewrite_id FROM identity.path_rewrite AS rewrite
      WHERE rewrite.parent_run_id = v_turn.parent_run_id AND rewrite.position_ref = v_turn.position_ref
        AND rewrite.path_seq < v_turn.path_seq AND rewrite.outcome IN ('READY','READY_WITH_RESERVATION')
      ORDER BY rewrite.path_seq DESC LIMIT 1));
END;
$$;

-- 0134's, with the attempt: the turn's own attempt's row, and the attempt's number.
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
    'content', rewrite.content_ciphertext, 'attempt', p_turn.attempt)
  FROM (SELECT 1) AS one LEFT JOIN identity.path_rewrite AS rewrite ON rewrite.run_id = p_turn.run_id AND rewrite.attempt = p_turn.attempt
$$;

-- 0134's, with the attempt: each dig once, by its newest turn (an earlier attempt's FAILED turn is history the page does not list), and
-- the dig's own entry says whether an attempt is opened that has not taken its turn yet (`attempt_open`).
CREATE OR REPLACE FUNCTION identity.path_rewrites_json(p_run_id uuid) RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path=pg_catalog
AS $$
  SELECT jsonb_build_object(
    'paths', COALESCE((SELECT jsonb_agg(identity.path_rewrite_entry_json(turn) ORDER BY turn.position_ref, turn.path_seq)
      FROM identity.path_rewrite_turn AS turn WHERE turn.parent_run_id = p_run_id
        AND NOT EXISTS (SELECT 1 FROM identity.path_rewrite_turn AS later WHERE later.run_id = turn.run_id AND later.attempt > turn.attempt)), '[]'::jsonb),
    'own', (SELECT identity.path_rewrite_entry_json(turn) || jsonb_build_object('attempt_open', EXISTS (SELECT 1 FROM identity.dig_attempt AS opened
        WHERE opened.dig_run_id = turn.run_id AND opened.step = 'REWRITE' AND opened.attempt > turn.attempt))
      FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_run_id ORDER BY turn.attempt DESC LIMIT 1))
$$;

-- 4. The line rule (0138, as 0196 restated it) ----------------------------------------------------------------------------------------
-- 0196's, with one change: a private rewrite turn reads the row of its own attempt.
CREATE OR REPLACE FUNCTION identity.path_line_entries(p_parent_run_id uuid, p_position_ref text)
RETURNS TABLE (source text, entry_id uuid, run_id uuid, position_ref text, taken_at timestamptz, state text, changed boolean,
  held boolean, hidden boolean)
LANGUAGE sql
STABLE
SET search_path=pg_catalog
AS $$
  SELECT 'PATH_REWRITE'::text, rewrite.rewrite_id, turn.run_id, turn.position_ref, turn.taken_at, COALESCE(rewrite.outcome, 'WRITING'),
    NULL::boolean, false, false
  FROM identity.path_rewrite_turn AS turn LEFT JOIN identity.path_rewrite AS rewrite ON rewrite.run_id = turn.run_id AND rewrite.attempt = turn.attempt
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

-- 5. The rewrite sweep's list (0135) -------------------------------------------------------------------------------------------------
-- 0135's, with the attempt: a dig is listed while its newest turn has no row of its own attempt (a try kept for later stores nothing, so
-- it is listed again), or, at once, while an attempt opened for it has taken no turn yet (`since`: the attempt's opening). An earlier
-- turn of the path waits only while its own attempt's row is missing.
CREATE OR REPLACE FUNCTION identity.read_unwritten_path_rewrites(p_before timestamptz, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_before IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PATH_REWRITE_SWEEP_INVALID';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('run_id', open.run_id, 'parent_run_id', open.parent_run_id,
      'position_ref', open.position_ref, 'path_seq', open.path_seq, 'since', open.since) ORDER BY open.since, open.run_id)
    FROM (
      SELECT candidate.* FROM (
        SELECT input.run_id, pick_set.parent_run_id, pick_set.position_ref,
          CASE WHEN opened.attempt IS NOT NULL THEN NULL ELSE turn.path_seq END AS path_seq,
          CASE WHEN opened.attempt IS NOT NULL THEN opened.opened_at
            WHEN turn.run_id IS NULL THEN input.recorded_at
            ELSE GREATEST(turn.taken_at, COALESCE((SELECT max(earlier.recorded_at) FROM identity.path_rewrite AS earlier
              WHERE earlier.parent_run_id = turn.parent_run_id AND earlier.position_ref = turn.position_ref
                AND earlier.path_seq < turn.path_seq), turn.taken_at)) END AS since,
          opened.attempt IS NULL AND turn.run_id IS NOT NULL AND EXISTS (SELECT 1 FROM identity.path_rewrite_turn AS earlier
            WHERE earlier.parent_run_id = turn.parent_run_id AND earlier.position_ref = turn.position_ref
              AND earlier.path_seq < turn.path_seq
              AND NOT EXISTS (SELECT 1 FROM identity.path_rewrite AS rewrite WHERE rewrite.run_id = earlier.run_id AND rewrite.attempt = earlier.attempt)) AS waiting,
          turn.run_id IS NULL OR opened.attempt IS NOT NULL
            OR NOT EXISTS (SELECT 1 FROM identity.path_rewrite AS rewrite WHERE rewrite.run_id = turn.run_id AND rewrite.attempt = turn.attempt) AS unwritten,
          opened.attempt IS NOT NULL AS opened_now
        FROM identity.path_rewrite_input AS input
          JOIN identity.dig_pick_set AS pick_set ON pick_set.run_id = input.run_id
          LEFT JOIN LATERAL (SELECT newest.* FROM identity.path_rewrite_turn AS newest WHERE newest.run_id = input.run_id
            ORDER BY newest.attempt DESC LIMIT 1) AS turn ON true
          LEFT JOIN LATERAL (SELECT attempt_row.attempt, attempt_row.opened_at FROM identity.dig_attempt AS attempt_row
            WHERE attempt_row.dig_run_id = input.run_id AND attempt_row.step = 'REWRITE' AND turn.run_id IS NOT NULL AND attempt_row.attempt > turn.attempt
            ORDER BY attempt_row.attempt DESC LIMIT 1) AS opened ON true
      ) AS candidate
      WHERE candidate.unwritten AND NOT candidate.waiting AND (candidate.since <= p_before OR candidate.opened_now)
        AND identity.web_evidence_run_owner(candidate.run_id) IS NOT NULL
        AND identity.web_evidence_run_owner(candidate.parent_run_id) IS NOT DISTINCT FROM identity.web_evidence_run_owner(candidate.run_id)
      ORDER BY candidate.since, candidate.run_id
      LIMIT p_limit
    ) AS open), '[]'::jsonb);
END;
$$;

-- 6. The passage rule (0139, as 0196 restated it) ----------------------------------------------------------------------------------
-- 0196's rule, with the private dig's case widened: it holds while its newest turn has no row of its own attempt, while an attempt is open
-- that has taken no turn yet, and while its newest row FAILED in the last 14 days with fewer than three attempts (the release sweep or
-- the Owner may still open another, which writes from the passages). The public cases are 0196's word for word.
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
        AND (NOT EXISTS (SELECT 1 FROM identity.path_rewrite AS rewrite WHERE rewrite.run_id = p_run_id
              AND rewrite.attempt = (SELECT max(turn.attempt) FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_run_id))
          OR EXISTS (SELECT 1 FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = p_run_id AND opened.step = 'REWRITE'
              AND opened.attempt > (SELECT max(turn.attempt) FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_run_id))
          OR EXISTS (SELECT 1 FROM identity.path_rewrite AS rewrite WHERE rewrite.run_id = p_run_id AND rewrite.outcome = 'FAILED'
              AND rewrite.attempt = (SELECT max(turn.attempt) FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_run_id)
              AND rewrite.recorded_at > clock_timestamp() - interval '14 days'
              AND (SELECT count(*) FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = p_run_id) < 2)))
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

-- 7. The runner's functions ----------------------------------------------------------------------------------------------------------
-- A later attempt's turn: 0134's identity.take_path_rewrite_turn, for attempt 2 or 3 of a private dig whose REWRITE attempt row is there
-- and whose attempt before it has its FAILED row. The turn is taken at the END of the path's line (the next path_seq). TAKEN, ALREADY,
-- NOT_LIVE, NO_TURN (the dig took no first turn), NO_ATTEMPT, NOT_FAILED.
CREATE OR REPLACE FUNCTION identity.take_path_rewrite_turn_attempt(p_dig_run_id uuid, p_attempt smallint)
RETURNS TABLE (outcome text, path_seq integer)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
#variable_conflict use_column
DECLARE
  v_first identity.path_rewrite_turn%ROWTYPE;
  v_turn identity.path_rewrite_turn%ROWTYPE;
  v_owner uuid;
  v_seq integer;
BEGIN
  IF p_dig_run_id IS NULL OR p_attempt IS NULL OR p_attempt NOT BETWEEN 2 AND 3 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PATH_REWRITE_INVALID';
  END IF;
  SELECT * INTO v_first FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_dig_run_id AND turn.attempt = 1;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NO_TURN'::text, NULL::integer; RETURN; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || LEAST(p_dig_run_id, v_first.parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || GREATEST(p_dig_run_id, v_first.parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:path-rewrite:' || v_first.parent_run_id::text || ':' || v_first.position_ref, 0));
  v_owner := identity.web_evidence_run_owner(p_dig_run_id);
  IF v_owner IS NULL OR identity.web_evidence_run_owner(v_first.parent_run_id) IS DISTINCT FROM v_owner THEN
    RETURN QUERY SELECT 'NOT_LIVE'::text, NULL::integer; RETURN;
  END IF;
  SELECT * INTO v_turn FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_dig_run_id AND turn.attempt = p_attempt;
  IF FOUND THEN RETURN QUERY SELECT 'ALREADY'::text, v_turn.path_seq; RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = p_dig_run_id AND opened.attempt = p_attempt
      AND opened.step = 'REWRITE') THEN
    RETURN QUERY SELECT 'NO_ATTEMPT'::text, NULL::integer; RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM identity.path_rewrite AS rewrite WHERE rewrite.run_id = p_dig_run_id AND rewrite.attempt = p_attempt - 1
      AND rewrite.outcome = 'FAILED') THEN
    RETURN QUERY SELECT 'NOT_FAILED'::text, NULL::integer; RETURN;
  END IF;
  SELECT COALESCE(max(turn.path_seq), 0) + 1 INTO v_seq FROM identity.path_rewrite_turn AS turn
  WHERE turn.parent_run_id = v_first.parent_run_id AND turn.position_ref = v_first.position_ref;
  INSERT INTO identity.path_rewrite_turn (run_id, owner_ref, parent_run_id, position_ref, path_seq, attempt)
  VALUES (p_dig_run_id, v_owner, v_first.parent_run_id, v_first.position_ref, v_seq, p_attempt);
  RETURN QUERY SELECT 'TAKEN'::text, v_seq;
END;
$$;

-- A later attempt's row, on that attempt's turn, held to the whole line as 0169's identity.record_path_rewrite_in_line_with_settings
-- holds the first: RECORDED, ALREADY, NOT_LIVE, NO_TURN, WAIT_TURN, BASE_MOVED. The row's checks are 0134's (the table's rules).
CREATE OR REPLACE FUNCTION identity.record_path_rewrite_attempt(p_attempt smallint, p_line_base_kind text, p_line_base_id uuid,
  p_rewrite_id uuid, p_dig_run_id uuid, p_parent_answer_version integer, p_based_on_rewrite_id uuid, p_outcome text, p_failure_code text,
  p_fate_before text, p_fate_after text, p_verdict_outcome text, p_verdict_scope text, p_writer_lineage jsonb,
  p_checker_lineage jsonb, p_rounds smallint, p_artifact_refs jsonb, p_content jsonb, p_attestation bytea, p_settings_version bigint) RETURNS text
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
  IF p_attempt IS NULL OR p_attempt NOT BETWEEN 2 AND 3 OR p_rewrite_id IS NULL OR p_dig_run_id IS NULL OR p_artifact_refs IS NULL THEN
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
    checker_lineage, rounds, artifact_refs, content_ciphertext, content_attestation, settings_version, attempt)
  VALUES (p_rewrite_id, p_dig_run_id, v_owner, v_turn.parent_run_id, p_parent_answer_version, v_turn.position_ref,
    v_turn.path_seq, p_based_on_rewrite_id, p_outcome, p_failure_code, p_fate_before, p_fate_after, p_verdict_outcome,
    p_verdict_scope, p_writer_lineage, p_checker_lineage, p_rounds, p_artifact_refs, p_content, p_attestation, p_settings_version, p_attempt);
  RETURN 'RECORDED';
END;
$$;

-- Opens the next attempt of a private dig's rewrite, at most the third, as 0196's identity.open_dig_attempt opens a public dig's:
-- {outcome, attempt}. OPENED; ALREADY (one is open that has not written its row yet, or the release sweep opened one for this dig under
-- this release, or the Owner's operation did); NOT_FOUND (no live private dig with a first turn); NO_ATTEMPT_LEFT; NOT_FAILED (the
-- dig's newest row is not FAILED).
CREATE OR REPLACE FUNCTION identity.open_private_dig_attempt(p_run_id uuid, p_opened_by text, p_release_key text,
  p_staff_operation_id uuid, p_actor_staff_id uuid, p_writer_ref text, p_checker_ref text) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_first identity.path_rewrite_turn%ROWTYPE;
  v_newest smallint;
  v_next smallint;
BEGIN
  IF p_run_id IS NULL OR p_opened_by IS NULL OR p_opened_by NOT IN ('SWEEP','STAFF')
    OR (p_opened_by = 'SWEEP') <> (p_release_key IS NOT NULL) OR (p_opened_by = 'STAFF') <> (p_staff_operation_id IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_ATTEMPT_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-attempt:' || p_run_id::text, 0));
  SELECT * INTO v_first FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_run_id AND turn.attempt = 1;
  IF NOT FOUND OR identity.web_evidence_run_owner(p_run_id) IS NULL THEN
    RETURN jsonb_build_object('outcome', 'NOT_FOUND', 'attempt', NULL);
  END IF;
  IF p_opened_by = 'STAFF' AND EXISTS (SELECT 1 FROM identity.dig_attempt AS opened WHERE opened.staff_operation_id = p_staff_operation_id) THEN
    RETURN jsonb_build_object('outcome', 'ALREADY', 'attempt', (SELECT opened.attempt FROM identity.dig_attempt AS opened WHERE opened.staff_operation_id = p_staff_operation_id));
  END IF;
  IF p_opened_by = 'SWEEP' AND EXISTS (SELECT 1 FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = p_run_id AND opened.release_key = p_release_key) THEN
    RETURN jsonb_build_object('outcome', 'ALREADY', 'attempt', NULL);
  END IF;
  SELECT max(turn.attempt) INTO v_newest FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = p_run_id;
  SELECT COALESCE(max(opened.attempt), 1) + 1 INTO v_next FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = p_run_id;
  IF v_next > 3 THEN RETURN jsonb_build_object('outcome', 'NO_ATTEMPT_LEFT', 'attempt', NULL); END IF;
  IF v_next - 1 > v_newest OR NOT EXISTS (SELECT 1 FROM identity.path_rewrite AS rewrite WHERE rewrite.run_id = p_run_id
      AND rewrite.attempt = v_newest AND rewrite.outcome = 'FAILED') THEN
    RETURN jsonb_build_object('outcome', 'NOT_FAILED', 'attempt', NULL);
  END IF;
  INSERT INTO identity.dig_attempt (dig_run_id, attempt, owner_ref, step, opened_by, release_key, staff_operation_id, actor_staff_id, writer_ref, checker_ref)
  VALUES (p_run_id, v_next, v_first.owner_ref, 'REWRITE', p_opened_by, p_release_key, p_staff_operation_id, p_actor_staff_id,
    CASE WHEN p_opened_by = 'STAFF' THEN p_writer_ref END, CASE WHEN p_opened_by = 'STAFF' THEN p_checker_ref END);
  RETURN jsonb_build_object('outcome', 'OPENED', 'attempt', v_next);
END;
$$;

-- What the release sweep may try again among private digs, oldest failure first, codes and ids only, in 0196's list's shape ({kind:
-- REWRITE}): a live private dig whose newest rewrite row FAILED since p_since, its material stored, with an attempt left and none open.
CREATE OR REPLACE FUNCTION identity.read_private_dig_attempt_candidates(p_since timestamptz, p_release_key text, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_since IS NULL OR p_release_key IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_ATTEMPT_LIST_INVALID';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('dig_run_id', listed.dig_run_id, 'kind', 'REWRITE', 'failed_at', listed.failed_at,
      'failure_code', listed.failure_code, 'debate_failed', listed.debate_failed, 'attempts', listed.attempts, 'this_release', listed.this_release)
      ORDER BY listed.failed_at, listed.dig_run_id)
    FROM (SELECT rewrite.run_id AS dig_run_id, rewrite.recorded_at AS failed_at, rewrite.failure_code,
        EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = rewrite.run_id AND work.state = 'FAILED') AS debate_failed,
        1 + (SELECT count(*) FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = rewrite.run_id) AS attempts,
        EXISTS (SELECT 1 FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = rewrite.run_id AND opened.release_key = p_release_key) AS this_release
      FROM identity.path_rewrite AS rewrite
      WHERE rewrite.outcome = 'FAILED' AND rewrite.recorded_at >= p_since
        AND rewrite.attempt = (SELECT max(turn.attempt) FROM identity.path_rewrite_turn AS turn WHERE turn.run_id = rewrite.run_id)
        AND NOT EXISTS (SELECT 1 FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = rewrite.run_id AND opened.attempt > rewrite.attempt)
        AND EXISTS (SELECT 1 FROM identity.path_rewrite_input AS input WHERE input.run_id = rewrite.run_id)
        AND (SELECT count(*) FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = rewrite.run_id) < 2
        AND identity.web_evidence_run_owner(rewrite.run_id) IS NOT NULL
      ORDER BY 2, 1 LIMIT p_limit) AS listed), '[]'::jsonb);
END;
$$;

-- 8. The Team page's list and its one action (the Owner's) -------------------------------------------------------------------------
-- The private digs whose rewrite, climb or main answer failed or stands still, newest first, from the last p_days days, in 0196's list's
-- shape with `private` true: ids, codes, models and times only, never the person's words, and no publication. Its rewrite rows are its
-- step-0 levels (every attempt), its rows above, its failed main-answer versions, its later attempts, its last failed model calls (the
-- rewrite's, the climb's and the answer's), what its calls were charged by kind, and the models its panel holds.
CREATE OR REPLACE FUNCTION identity.failed_private_dig_steps(p_days integer, p_limit integer) RETURNS jsonb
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
    SELECT first.run_id AS dig_run_id, GREATEST(first.taken_at, COALESCE(newest.recorded_at, first.taken_at)) AS row_time,
      jsonb_build_object(
        'private', true, 'dig_run_id', first.run_id, 'debate_run_id', first.parent_run_id, 'publication_ref', NULL,
        'position_ref', first.position_ref, 'pseudonym', identity_user.pseudonym, 'contributed_at', first.taken_at,
        'outcome', CASE WHEN newest.outcome = 'FAILED' THEN 'UNAVAILABLE' WHEN newest.outcome IS NOT NULL THEN 'ALLOWED' END,
        'checked_at', newest.recorded_at,
        'levels', COALESCE((SELECT jsonb_agg(level ORDER BY level->>'step', (level->>'attempt')::integer) FROM (
            SELECT jsonb_build_object('update_id', COALESCE(written.rewrite_id, turn.run_id), 'step', 0, 'attempt', turn.attempt,
              'taken_at', turn.taken_at, 'outcome', COALESCE(written.outcome, 'WRITING'), 'failure_code', written.failure_code,
              'recorded_at', written.recorded_at, 'rounds', written.rounds,
              'writer', written.writer_lineage->>'provider_ref', 'checker', written.checker_lineage->>'provider_ref') AS level
            FROM identity.path_rewrite_turn AS turn
              LEFT JOIN identity.path_rewrite AS written ON written.run_id = turn.run_id AND written.attempt = turn.attempt
            WHERE turn.run_id = first.run_id
            UNION ALL
            SELECT jsonb_build_object('update_id', turn.update_id, 'step', turn.climb_step, 'attempt', turn.attempt,
              'taken_at', turn.taken_at, 'outcome', COALESCE(written.outcome, 'WRITING'), 'failure_code', written.failure_code,
              'recorded_at', written.recorded_at, 'rounds', written.rounds,
              'writer', written.writer_lineage->>'provider_ref', 'checker', written.checker_lineage->>'provider_ref')
            FROM identity.path_update_turn AS turn LEFT JOIN identity.path_update AS written ON written.update_id = turn.update_id
            WHERE turn.run_id = first.run_id) AS levels), '[]'::jsonb),
        'answers', COALESCE((SELECT jsonb_agg(jsonb_build_object('update_id', main.update_id, 'outcome', main.outcome, 'failure_code', main.failure_code,
            'recorded_at', main.recorded_at) ORDER BY main.recorded_at)
          FROM identity.main_answer_update AS main WHERE main.trigger_run_id = first.run_id), '[]'::jsonb),
        'attempts', COALESCE((SELECT jsonb_agg(jsonb_build_object('attempt', opened.attempt, 'step', opened.step, 'opened_by', opened.opened_by,
            'release_key', opened.release_key, 'writer_ref', opened.writer_ref, 'checker_ref', opened.checker_ref, 'opened_at', opened.opened_at,
            'ended_at', ended.ended_at, 'end_outcome', ended.outcome) ORDER BY opened.attempt)
          FROM identity.dig_attempt AS opened LEFT JOIN identity.dig_attempt_end AS ended ON ended.dig_run_id = opened.dig_run_id AND ended.attempt = opened.attempt
          WHERE opened.dig_run_id = first.run_id), '[]'::jsonb),
        'failed_calls', COALESCE((SELECT jsonb_agg(jsonb_build_object('call_site_key', call.call_site_key, 'subject', call.subject_item_id, 'model', call.actor_ref,
            'outcome', call.outcome, 'finished_at', call.finished_at, 'reply_ref', call.raw_artifact_ref, 'parse_status', call.parse_status, 'maker', call.maker)
            ORDER BY call.sequence DESC)
          FROM (SELECT entry.sequence, entry.call_site_key, entry.subject_item_id, entry.actor_ref, entry.outcome, entry.finished_at, entry.raw_artifact_ref,
              artifact.parse_status, artifact.maker
            FROM ledger.ledger_entry AS entry LEFT JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref
            WHERE entry.run_id = first.run_id AND entry.action_kind = 'MODEL_CALL' AND entry.outcome <> 'OK'
              AND (entry.call_site_key LIKE 'PATH_REWRITE:%' OR entry.call_site_key LIKE 'PATH_CLIMB:%' OR entry.call_site_key LIKE 'ANSWER_UPDATE:%')
            ORDER BY entry.sequence DESC LIMIT 12) AS call), '[]'::jsonb),
        'charged', COALESCE((SELECT jsonb_object_agg(spent.spend_source, spent.total) FROM (SELECT spend.spend_source, sum(spend.charge_micros)::bigint AS total
            FROM ledger.model_spend AS spend WHERE spend.run_id = first.run_id
              AND spend.spend_source IN ('PATH_REWRITE','PATH_CLIMB','ANSWER_UPDATE') GROUP BY spend.spend_source) AS spent), '{}'::jsonb),
        'panel', COALESCE((SELECT jsonb_agg(member->>'provider_ref' ORDER BY ordinal) FROM core.run AS run,
            jsonb_array_elements(run.discovered_panel) WITH ORDINALITY AS panel(member, ordinal) WHERE run.run_id = first.run_id), '[]'::jsonb)
      ) AS row_json
    FROM identity.path_rewrite_turn AS first
      LEFT JOIN LATERAL (SELECT written.outcome, written.recorded_at FROM identity.path_rewrite_turn AS turn
          LEFT JOIN identity.path_rewrite AS written ON written.run_id = turn.run_id AND written.attempt = turn.attempt
        WHERE turn.run_id = first.run_id ORDER BY turn.attempt DESC LIMIT 1) AS newest ON true
      LEFT JOIN identity."user" AS identity_user ON identity_user.owner_ref = first.owner_ref
    WHERE first.attempt = 1 AND first.taken_at > clock_timestamp() - pg_catalog.make_interval(days => p_days)
      AND identity.web_evidence_run_owner(first.run_id) IS NOT NULL
      AND (newest.outcome = 'FAILED'
        OR (newest.outcome IS NULL AND first.taken_at < clock_timestamp() - interval '20 minutes')
        OR EXISTS (SELECT 1 FROM identity.path_update AS failed WHERE failed.run_id = first.run_id AND failed.outcome = 'FAILED')
        OR EXISTS (SELECT 1 FROM identity.main_answer_update AS main WHERE main.trigger_run_id = first.run_id AND main.outcome = 'FAILED'))
    ORDER BY 2 DESC, 1 LIMIT p_limit) AS listed), '[]'::jsonb);
END;
$$;

-- 0196's door, with the private list beside the public one: each list newest first, the private rows marked `private`.
CREATE OR REPLACE FUNCTION staff.read_failed_dig_steps(p_context jsonb, p_token text, p_days integer, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_result jsonb;
BEGIN
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 v_result:=identity.failed_dig_steps(p_days,p_limit) || identity.failed_private_dig_steps(p_days,p_limit);
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 RETURN v_result;
END $$;

-- 0196's door, with one change: a REWRITE step opens a private dig's attempt (identity.open_private_dig_attempt).
CREATE OR REPLACE FUNCTION staff.open_dig_retry(p_context jsonb, p_token text, p_run_id uuid, p_step text, p_operation uuid,
  p_writer_ref text, p_checker_ref text, p_alert jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_staff uuid:=(p_context->>'staffId')::uuid; v_user uuid:=(p_context->>'userId')::uuid; v_opened jsonb; v_request jsonb;
BEGIN
 IF p_run_id IS NULL OR p_operation IS NULL OR p_step IS NULL OR p_step NOT IN ('CONTRIBUTION','CLIMB','REWRITE') THEN RAISE EXCEPTION 'DIG_RETRY_INVALID'; END IF;
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 -- A try changes what a person is charged for: it waits for the team tools, so each one has its audit row and its alert.
 IF p_alert IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='STAFF_ALERT_UNAVAILABLE'; END IF;
 v_opened:=CASE WHEN p_step='REWRITE' THEN identity.open_private_dig_attempt(p_run_id,'STAFF',NULL,p_operation,v_staff,p_writer_ref,p_checker_ref)
   ELSE identity.open_dig_attempt(p_run_id,p_step,'STAFF',NULL,p_operation,v_staff,p_writer_ref,p_checker_ref) END;
 IF v_opened->>'outcome'='OPENED' THEN
  v_request:=jsonb_build_array(v_staff,p_run_id,p_step,p_operation,p_writer_ref,p_checker_ref);
  PERFORM staff.record_mutation(p_operation,'GRANT',v_staff,v_staff,
   jsonb_build_object('code','SECURITY_RESPONSE','ticketRef','dig-retry:'||(v_opened->>'attempt')),v_user,p_alert,v_request);
 END IF;
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 RETURN v_opened;
END $$;

-- 9. The account's export (0196's reader) ------------------------------------------------------------------------------------------
-- 0196's, with one change: a REWRITE attempt ends with its own turn's row (FINISHED unless the row FAILED).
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
        'ended_at', CASE WHEN opened.step = 'CLIMB' THEN ended.ended_at WHEN opened.step = 'REWRITE' THEN own_row.recorded_at
          WHEN newer.attempt IS NULL AND contribution.outcome IS NOT NULL THEN contribution.checked_at END,
        'outcome', CASE WHEN opened.step = 'CLIMB' THEN ended.outcome
          WHEN opened.step = 'REWRITE' THEN CASE WHEN own_row.outcome = 'FAILED' THEN 'FAILED' WHEN own_row.outcome IS NOT NULL THEN 'FINISHED' END
          WHEN newer.attempt IS NOT NULL THEN 'FAILED'
          WHEN contribution.outcome = 'UNAVAILABLE' THEN 'FAILED' WHEN contribution.outcome IS NOT NULL THEN 'FINISHED' END)
      ORDER BY opened.opened_at, opened.dig_run_id, opened.attempt)
    FROM identity.dig_attempt AS opened
    LEFT JOIN identity.dig_attempt_end AS ended ON ended.dig_run_id = opened.dig_run_id AND ended.attempt = opened.attempt
    LEFT JOIN identity.public_contribution AS contribution ON contribution.dig_run_id = opened.dig_run_id
    LEFT JOIN identity.path_rewrite AS own_row ON opened.step = 'REWRITE' AND own_row.run_id = opened.dig_run_id AND own_row.attempt = opened.attempt
    LEFT JOIN LATERAL (SELECT later.attempt FROM identity.dig_attempt AS later WHERE later.dig_run_id = opened.dig_run_id
        AND later.step = 'CONTRIBUTION' AND later.attempt > opened.attempt LIMIT 1) AS newer ON opened.step = 'CONTRIBUTION'
    WHERE opened.owner_ref = v_owner_ref), '[]'::jsonb);
END
$$;

-- 10. The exact grants ----------------------------------------------------------------------------------------------------------------
-- The new functions keep the migration's owner, as 0196's do; the runner's on the cross-account marker, the opener also the staff owner's
-- (its door calls it), the Team page's list the staff owner's alone. The restated functions keep their owners and grants.
-- n1: reviewed gives only the new functions their grants; touches no earlier object's
REVOKE ALL ON FUNCTION identity.take_path_rewrite_turn_attempt(uuid,smallint),
  identity.record_path_rewrite_attempt(smallint,text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint),
  identity.open_private_dig_attempt(uuid,text,text,uuid,uuid,text,text), identity.read_private_dig_attempt_candidates(timestamptz,text,integer),
  identity.failed_private_dig_steps(integer,integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION identity.take_path_rewrite_turn_attempt(uuid,smallint) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.record_path_rewrite_attempt(smallint,text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.open_private_dig_attempt(uuid,text,text,uuid,uuid,text,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_private_dig_attempt_candidates(timestamptz,text,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.open_private_dig_attempt(uuid,text,text,uuid,uuid,text,text) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION identity.failed_private_dig_steps(integer,integer) TO debateai_staff_security_owner;

-- 11. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ---------------------------------------------------------------------
DO $private_dig_rewrite_attempts_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.path_rewrite_turn'::regclass AND k.conname = 'path_rewrite_turn_pkey'
      AND pg_catalog.pg_get_constraintdef(k.oid) = 'PRIMARY KEY (run_id, attempt)')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.path_rewrite'::regclass AND k.conname = 'path_rewrite_one_per_attempt'
      AND pg_catalog.pg_get_constraintdef(k.oid) = 'UNIQUE (run_id, attempt)')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.path_rewrite'::regclass AND k.conname = 'path_rewrite_one_per_dig') THEN
    RAISE EXCEPTION 'PRIVATE_DIG_REWRITE_ATTEMPTS_0197_CONTRACT keys';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.dig_attempt'::regclass AND k.conname = 'dig_attempt_contribution_fk')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.dig_attempt'::regclass AND k.conname = 'dig_attempt_rewrite_fk')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.dig_attempt'::regclass AND k.contype = 'f'
      AND k.conname NOT IN ('dig_attempt_contribution_fk', 'dig_attempt_rewrite_fk', 'dig_attempt_owner_ref_fkey')) THEN
    RAISE EXCEPTION 'PRIVATE_DIG_REWRITE_ATTEMPTS_0197_CONTRACT attempt links';
  END IF;
  FOREACH v_name IN ARRAY ARRAY['identity.take_path_rewrite_turn_attempt(uuid,smallint)',
    'identity.record_path_rewrite_attempt(smallint,text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint)',
    'identity.open_private_dig_attempt(uuid,text,text,uuid,uuid,text,text)', 'identity.read_private_dig_attempt_candidates(timestamptz,text,integer)'] LOOP
    IF NOT pg_catalog.has_function_privilege('debateai_rls_all_accounts', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION 'PRIVATE_DIG_REWRITE_ATTEMPTS_0197_CONTRACT runner %', v_name;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') THEN
        RAISE EXCEPTION 'PRIVATE_DIG_REWRITE_ATTEMPTS_0197_CONTRACT privilege % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF pg_catalog.has_function_privilege(v_role, 'identity.failed_private_dig_steps(integer,integer)', 'EXECUTE') THEN
      RAISE EXCEPTION 'PRIVATE_DIG_REWRITE_ATTEMPTS_0197_CONTRACT staff list %', v_role;
    END IF;
  END LOOP;
END
$private_dig_rewrite_attempts_contract$;
