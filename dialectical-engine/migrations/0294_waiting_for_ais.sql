-- 0294 · A debate or dig that waits for AIs (migrations/lineage/README.md "A debate or dig that waits for AIs (0294)").
--
-- Plain words. Ana presses Start while only one company's AIs answer. Until this step she was told to try again later. From this step her
-- debate is made and waits in line, and it starts on its own when the AIs of two companies answer again. The waiting line already keeps why
-- a run waits (0083's core.run_wait_reason), but each reason it knows holds something else back: a run that waits for the site holds back
-- everybody's new debates, and that reason's list is closed. A run that waits for AIs holds back nobody. So the line keeps the person's own
-- reason for it, which holds back nobody while its next look is ahead, and this step keeps the true one beside it:
--   core.run_ais_wait          one row each time a waiting run begins to wait for AIs, or is found to wait for them no more. Never changed.
--                                BUSY         too few companies' AIs could be reached, or their gates had no room left for it.
--                                ONE_COMPANY  one company's AIs could be reached, and the person chose to wait for the others.
--                                REACHED      enough answer again: from here the run waits for whatever 0083's reason says (the person's month,
--                                             the site), or starts.
--   core.record_run_ais_wait   the one writer, for the waiting line on the API's system login: nothing for a run that waits no more, and
--                              nothing when the newest row says the same.
--   core.run_waits_for_ais     what a waiting run waits for now: BUSY, ONE_COMPANY, or nothing (it does not wait for AIs, or is not the
--                              caller's to read).
--   core.count_ais_wait        how many debates and digs wait for AIs at a moment, of how many people, and for how long the oldest does: from
--                              the moment it began to wait for AIs, not from when it entered the line (its month may have been full before).
--   core.provider_absent_since how long an AI has been away: the moment of its first failed check after its last good one, or nothing. The longer
--                              it has been away, the longer the line lets it rest before a debate is started only to find out.
--
-- Ana's debate may start and find, at its first look at each AI, that they went away again. It has asked them nothing yet, so it goes back to
-- its place instead of ending. 0083 keeps one start a run, for good, so the way back stands beside it:
--   core.run_line_return       one row each time a started run went back in line before it asked any AI: its job then, and when.
--   core.run_line_restart      one row when such a run started again. A run is back in line while its newest return has none.
--   core.run_in_line_v         the line as this release reads it: 0123's core.run_waiting_v with the runs that are back in it. The release before
--                              keeps its own view, where such a run is one that started: it leaves it alone, and this release finds it again.
--   core.run_is_back_in_line   whether a run is back in line now.
--   core.return_run_to_line    the runner's: one statement gives the job back, takes it out, and puts the run in its place, waiting for AIs.
--   core.start_returned_run    the line's: such a run starts again, in the release that admitted it or, as 0279 does, in the current one.
--   core.runs_restarted_since  the runs that started again since a moment.
--
-- While her debate is back in line Ana may take it back, and the question she started it from must still be there. 0293 reads a run that
-- started once as one that goes on: its Cancel answers "started", and its question has served and is removed. Beside it:
--   identity.take_back_waiting_run     the person's Cancel, for a run that waits for the first time (0293's own) or is back in line.
--   identity.hold_run_question         0293's row for the question of any run just accepted, one that started at once too: that one may go back
--                                      in line as well, and then its question would be gone.
--   identity.run_question_state        where the question of one run stands: it has served only when its run can go back in line no more.
--   identity.read_away_questions       the person's own kept questions that are away.
--   identity.read_served_questions     the kept questions that have served, for the API's pass that removes them.
--   core.run_is_leaving                whether a run is being deleted by its person: nothing starts it, and it is no longer theirs to take back.
--   core.run_last_successor            the run that took a run's place (0123), and the one after it; the run itself when none did.
-- Codes, counts and moments only: nothing a person or a model wrote. A row leaves only with its run's own place in line, which is never deleted.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          three new tables, one new view and fifteen new functions, which the release before never reads or calls; no earlier table,
--                   column, index, trigger, function, view or grant changes. To that release such a run is an ordinary one that waits for its own person
--                   (0083's PERSON with its next look), which it starts, or re-admits, at that look.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: IF NOT EXISTS, CREATE OR REPLACE of names no earlier migration defines, DROP TRIGGER IF EXISTS.

-- 1. The rows ------------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS core.run_ais_wait (
  mark_no bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT run_ais_wait_pkey PRIMARY KEY,
  run_id uuid NOT NULL CONSTRAINT run_ais_wait_run REFERENCES core.run_wait(run_id),
  waits_for text NOT NULL CONSTRAINT run_ais_wait_waits_for CHECK (waits_for IN ('BUSY','ONE_COMPANY','REACHED')),
  -- The moment the line looked at, by the API's clock; and when the row was written.
  evaluated_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS run_ais_wait_newest ON core.run_ais_wait (run_id, mark_no DESC);
SELECT core.install_truncate_guard('core.run_ais_wait');
DROP TRIGGER IF EXISTS reject_mutation ON core.run_ais_wait;
CREATE TRIGGER reject_mutation BEFORE UPDATE OR DELETE ON core.run_ais_wait
FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

-- 2. The line, with the runs that are back in it --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS core.run_line_return (
  return_no bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT run_line_return_pkey PRIMARY KEY,
  run_id uuid NOT NULL CONSTRAINT run_line_return_run REFERENCES core.run_wait(run_id),
  -- The job it gave back, which is gone: its next start queues a new one.
  work_item_id uuid NOT NULL CONSTRAINT run_line_return_job UNIQUE,
  returned_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS run_line_return_newest ON core.run_line_return (run_id, return_no DESC);
CREATE TABLE IF NOT EXISTS core.run_line_restart (
  return_no bigint NOT NULL CONSTRAINT run_line_restart_pkey PRIMARY KEY CONSTRAINT run_line_restart_return REFERENCES core.run_line_return(return_no),
  started_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS run_line_restart_when ON core.run_line_restart (started_at);
SELECT core.install_truncate_guard('core.run_line_return');
SELECT core.install_truncate_guard('core.run_line_restart');
DROP TRIGGER IF EXISTS reject_mutation ON core.run_line_return;
CREATE TRIGGER reject_mutation BEFORE UPDATE OR DELETE ON core.run_line_return
FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();
DROP TRIGGER IF EXISTS reject_mutation ON core.run_line_restart;
CREATE TRIGGER reject_mutation BEFORE UPDATE OR DELETE ON core.run_line_restart
FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

-- Inside a request, only of the caller's own run.
CREATE OR REPLACE FUNCTION core.run_is_back_in_line(p_run_id uuid) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT EXISTS (SELECT 1 FROM core.run_line_return AS back WHERE back.run_id = p_run_id
      AND NOT EXISTS (SELECT 1 FROM core.run_line_restart AS again WHERE again.return_no = back.return_no))
    AND identity.request_owner_matches((SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id
      ORDER BY event.at_seq DESC LIMIT 1))
$$;

-- 0123's core.run_waiting_v, its columns and its rules in the same order, read with the reader's own rights as 0130 made that one; the first
-- rule alone differs: a run that started waits again while it is back in line.
CREATE OR REPLACE VIEW core.run_in_line_v WITH (security_invoker = true) AS
SELECT wait.run_id,
       wait.waiting_since,
       run_owner.owner_ref,
       CASE WHEN run_owner.owner_ref IS NULL THEN run.asker_id END AS legacy_asker_id,
       run.plan_tier,
       run.composition_budget_tier,
       COALESCE((run.depth_params->>'depth')::integer, 1) AS depth,
       jsonb_array_length(run.discovered_panel) AS maker_count,
       reason.waits_for,
       reason.person_recheck_at,
       reason.evaluated_at AS reason_at,
       reason.recorded_at AS reason_recorded_at
FROM core.run_wait AS wait
JOIN core.run AS run ON run.run_id = wait.run_id
LEFT JOIN LATERAL (
  SELECT event.owner_ref
  FROM core.run_ownership_event AS event
  WHERE event.run_id = wait.run_id
  ORDER BY event.at_seq DESC
  LIMIT 1
) AS latest ON true
CROSS JOIN LATERAL (
  SELECT CASE
           WHEN latest.owner_ref IS NOT NULL THEN latest.owner_ref
           WHEN run.asker_id LIKE 'owner:%' THEN substr(run.asker_id, 7)::uuid
         END AS owner_ref
) AS run_owner
LEFT JOIN LATERAL (
  SELECT recorded.waits_for, recorded.person_recheck_at, recorded.evaluated_at, recorded.recorded_at
  FROM core.run_wait_reason AS recorded
  WHERE recorded.run_id = wait.run_id
  ORDER BY recorded.recorded_at DESC, recorded.reason_id DESC
  LIMIT 1
) AS reason ON true
WHERE (NOT EXISTS (SELECT 1 FROM core.run_wait_start AS started WHERE started.run_id = wait.run_id)
    OR core.run_is_back_in_line(wait.run_id))
  AND NOT EXISTS (
    SELECT 1 FROM core.work_item AS work WHERE work.run_id = wait.run_id AND work.state = 'FAILED'
  )
  AND (run.content_encryption_version IS DISTINCT FROM 1
    OR core.run_private_content_is_live(wait.run_id))
  AND (run_owner.owner_ref IS NULL OR EXISTS (
    SELECT 1 FROM identity."user" AS account
    WHERE account.owner_ref = run_owner.owner_ref AND account.state = 'active'
  ))
  AND NOT EXISTS (SELECT 1 FROM core.run_supersession s WHERE s.old_run_id = wait.run_id);

-- 3. The writer ----------------------------------------------------------------------------------------------------------------------
-- TRUE: a row was written. FALSE: the run waits no more (the view of section 2 reads each reason why), the newest row says the same, or REACHED for a run
-- that never waited for AIs. The run's own row in line is locked first, as 0279's start locks it, so a run that starts at the same moment is
-- found started, and two writers give one run its rows in order.
CREATE OR REPLACE FUNCTION core.record_run_ais_wait(p_run_id uuid, p_waits_for text, p_evaluated_at timestamptz) RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_newest text;
BEGIN
  IF p_run_id IS NULL OR p_waits_for IS NULL OR p_waits_for NOT IN ('BUSY','ONE_COMPANY','REACHED')
    OR p_evaluated_at IS NULL OR NOT pg_catalog.isfinite(p_evaluated_at) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_AIS_WAIT_INVALID';
  END IF;
  PERFORM 1 FROM core.run_wait AS wait WHERE wait.run_id = p_run_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM core.run_in_line_v AS line WHERE line.run_id = p_run_id) THEN RETURN false; END IF;
  SELECT mark.waits_for INTO v_newest FROM core.run_ais_wait AS mark WHERE mark.run_id = p_run_id ORDER BY mark.mark_no DESC LIMIT 1;
  IF COALESCE(v_newest, 'REACHED') = p_waits_for THEN RETURN false; END IF;
  INSERT INTO core.run_ais_wait (run_id, waits_for, evaluated_at) VALUES (p_run_id, p_waits_for, p_evaluated_at);
  RETURN true;
END;
$$;

-- 4. What a run waits for ------------------------------------------------------------------------------------------------------------
-- The newest row, or NULL when it says REACHED or there is none. Whether the run still waits is the view's to say; a caller asks it of a
-- waiting run. Inside a request, only of the caller's own run.
CREATE OR REPLACE FUNCTION core.run_waits_for_ais(p_run_id uuid) RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT CASE WHEN newest.waits_for = 'REACHED' THEN NULL ELSE newest.waits_for END
  FROM (SELECT mark.waits_for FROM core.run_ais_wait AS mark WHERE mark.run_id = p_run_id ORDER BY mark.mark_no DESC LIMIT 1) AS newest
  WHERE identity.request_owner_matches((SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id
    ORDER BY event.at_seq DESC LIMIT 1))
$$;

-- 5. How many wait -------------------------------------------------------------------------------------------------------------------
-- Always one row; oldest_seconds is NULL when nobody waits for AIs. A run that began after p_at is not counted.
CREATE OR REPLACE FUNCTION core.count_ais_wait(p_at timestamptz)
RETURNS TABLE (debates integer, digs integer, people integer, oldest_seconds integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT pg_catalog.count(*) FILTER (WHERE NOT counted.dig)::integer, pg_catalog.count(*) FILTER (WHERE counted.dig)::integer,
    pg_catalog.count(DISTINCT counted.person)::integer,
    pg_catalog.floor(EXTRACT(epoch FROM p_at - pg_catalog.min(counted.since)))::integer
  FROM (
    SELECT COALESCE(identity.run_is_dig(line.run_id), false) AS dig, COALESCE(line.owner_ref::text, line.legacy_asker_id) AS person,
      (SELECT pg_catalog.min(began.evaluated_at) FROM core.run_ais_wait AS began WHERE began.run_id = line.run_id
        AND began.mark_no > COALESCE((SELECT pg_catalog.max(ended.mark_no) FROM core.run_ais_wait AS ended
          WHERE ended.run_id = line.run_id AND ended.waits_for = 'REACHED'), 0)) AS since
    FROM core.run_in_line_v AS line
    WHERE EXISTS (SELECT 1 FROM core.run_ais_wait AS any_mark WHERE any_mark.run_id = line.run_id)
  ) AS counted
  WHERE counted.since <= p_at
$$;

-- 6. How long an AI has been away -----------------------------------------------------------------------------------------------------
-- 0022's record of the checks, by the moment each was made. NULL: the last one was good, or there is none.
CREATE OR REPLACE FUNCTION core.provider_absent_since(p_provider_ref text) RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT pg_catalog.min(away.probed_at) FROM core.provider_probe AS away
  WHERE away.provider_ref = p_provider_ref AND away.state = 'ABSENT'
    AND away.probed_at > COALESCE((SELECT good.probed_at FROM core.provider_probe AS good
      WHERE good.provider_ref = p_provider_ref AND good.state = 'HEALTHY' ORDER BY good.probed_at DESC LIMIT 1), '-infinity'::timestamptz)
$$;

-- 7. Back in line --------------------------------------------------------------------------------------------------------------------
-- TRUE: the run is back in its place, waiting for AIs, and its job is gone, so nothing holds a place, a hold or a runner for it. FALSE, and
-- nothing written: this worker holds no live claim on that job, the run has another job, an AI was already asked for it (answered or not), it
-- was not started by the line's room (it has no hold), or it could not wait any more (deleted, replaced, its account closed). A run that
-- started at once never had a place: it gets the one of the moment it started. Its reason is a person's own with the next look a day ahead,
-- as for every run that waits for AIs.
CREATE OR REPLACE FUNCTION core.return_run_to_line(p_run_id uuid, p_work_item_id uuid, p_worker_id text, p_returned_at timestamptz) RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_started timestamptz;
BEGIN
  IF p_run_id IS NULL OR p_work_item_id IS NULL OR p_worker_id IS NULL OR p_returned_at IS NULL OR NOT pg_catalog.isfinite(p_returned_at) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_LINE_RETURN_INVALID';
  END IF;
  PERFORM 1 FROM core.run_wait AS wait WHERE wait.run_id = p_run_id FOR UPDATE;
  PERFORM 1 FROM core.work_item AS item WHERE item.work_item_id = p_work_item_id AND item.run_id = p_run_id AND item.state = 'CLAIMED'
    AND item.claimed_by = p_worker_id AND item.claim_deadline > pg_catalog.clock_timestamp() FOR UPDATE;
  IF NOT FOUND
    OR EXISTS (SELECT 1 FROM core.work_item AS other WHERE other.run_id = p_run_id AND other.work_item_id <> p_work_item_id)
    OR EXISTS (SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.run_id = p_run_id AND entry.action_kind = 'MODEL_CALL')
    OR EXISTS (SELECT 1 FROM ledger.call_prompt AS prompt WHERE prompt.run_id = p_run_id) THEN
    RETURN false;
  END IF;
  -- Whole milliseconds, as every other place in line has: the site pages through the line by them, and would read a finer one again and again.
  SELECT pg_catalog.date_trunc('milliseconds', hold.opened_at) INTO v_started FROM ledger.model_spend_hold AS hold WHERE hold.run_id = p_run_id;
  IF NOT FOUND THEN RETURN false; END IF;
  BEGIN
    INSERT INTO core.run_wait (run_id, waiting_since) VALUES (p_run_id, v_started) ON CONFLICT (run_id) DO NOTHING;
    IF FOUND THEN INSERT INTO core.run_wait_start (run_id, started_at) VALUES (p_run_id, v_started); END IF;
    INSERT INTO core.run_line_return (run_id, work_item_id, returned_at) VALUES (p_run_id, p_work_item_id, p_returned_at);
    DELETE FROM core.work_item AS item WHERE item.work_item_id = p_work_item_id;
    IF NOT EXISTS (SELECT 1 FROM core.run_in_line_v AS line WHERE line.run_id = p_run_id) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='RUN_LINE_RETURN_NO_PLACE';
    END IF;
  EXCEPTION WHEN object_not_in_prerequisite_state THEN
    IF SQLERRM <> 'RUN_LINE_RETURN_NO_PLACE' THEN RAISE; END IF;
    RETURN false;
  END;
  INSERT INTO core.run_wait_reason (reason_id, run_id, evaluated_at, waits_for, person_recheck_at)
    VALUES (pg_catalog.gen_random_uuid(), p_run_id, p_returned_at, 'PERSON', p_returned_at + interval '1 day');
  PERFORM core.record_run_ais_wait(p_run_id, 'BUSY', p_returned_at) WHERE core.run_waits_for_ais(p_run_id) IS NULL;
  RETURN true;
END;
$$;

-- 8. Started again -------------------------------------------------------------------------------------------------------------------
-- The answer of the step that deletes debates, by name: until that step is applied there is no such function, and nothing is being deleted.
CREATE OR REPLACE FUNCTION core.run_is_leaving(p_run_id uuid) RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_leaving boolean := false;
BEGIN
  IF pg_catalog.to_regprocedure('debate_deletion.is_leaving(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT debate_deletion.is_leaving($1)' INTO v_leaving USING p_run_id;
  END IF;
  RETURN COALESCE(v_leaving, false);
END;
$$;

-- STARTED, or nothing written: NOT_WAITING (it is not back in line, is being deleted, or is not the caller's), else what 0279's move says. Without a release it
-- starts where it stands; with one it moves there first, both or neither. The run's own row in line is locked first, so of two starts the
-- second reads NOT_WAITING. The caller queues its new job in this same transaction; its hold is the one it was first started with.
CREATE OR REPLACE FUNCTION core.start_returned_run(p_run_id uuid, p_started_at timestamptz, p_to_release_key text, p_to_register_version bigint) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_owner uuid;
  v_moved text;
BEGIN
  IF p_run_id IS NULL OR p_started_at IS NULL OR (p_to_release_key IS NULL) <> (p_to_register_version IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_LINE_RESTART_INVALID';
  END IF;
  PERFORM 1 FROM core.run_wait AS wait WHERE wait.run_id = p_run_id FOR UPDATE;
  SELECT line.owner_ref INTO v_owner FROM core.run_in_line_v AS line WHERE line.run_id = p_run_id;
  IF NOT FOUND OR NOT identity.request_owner_matches(v_owner) OR NOT core.run_is_back_in_line(p_run_id)
    OR core.run_is_leaving(p_run_id) THEN RETURN 'NOT_WAITING'; END IF;
  IF p_to_release_key IS NOT NULL THEN
    IF v_owner IS NULL THEN RETURN 'NOT_WAITING'; END IF;
    v_moved := identity.record_run_handover(p_run_id, p_to_release_key, p_to_register_version);
    IF v_moved NOT IN ('MOVED', 'ALREADY') THEN RETURN v_moved; END IF;
  END IF;
  INSERT INTO core.run_line_restart (return_no, started_at)
    SELECT pg_catalog.max(back.return_no), p_started_at FROM core.run_line_return AS back WHERE back.run_id = p_run_id;
  RETURN 'STARTED';
END;
$$;

CREATE OR REPLACE FUNCTION core.runs_restarted_since(p_since timestamptz) RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT back.run_id FROM core.run_line_restart AS again JOIN core.run_line_return AS back ON back.return_no = again.return_no
  WHERE again.started_at > p_since
$$;

-- 9. Taken back by its person, and its kept question -----------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION core.run_last_successor(p_run_id uuid) RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  WITH RECURSIVE chain (run_id, depth) AS (
    SELECT p_run_id, 0
    UNION ALL
    SELECT edge.new_run_id, chain.depth + 1 FROM chain JOIN core.run_supersession AS edge ON edge.old_run_id = chain.run_id WHERE chain.depth < 100)
  SELECT chain.run_id FROM chain ORDER BY chain.depth DESC LIMIT 1
$$;

-- WAITING: the run waits, for the first time or back in line. STARTING: it started and asked no AI yet, so it may go back in line. SERVED: an AI
-- was asked for it, or its job ended, or its person deleted it. RETURNED: it was taken back, or closed, while it waited, so the question is the
-- person's to start again, and stays so when they delete that debate afterwards: this is asked before the deletion is. A job that the deletion
-- itself closed (PRIVATE_CONTENT_ERASED) takes nothing back. Read of the run that took its place, where one did.
CREATE OR REPLACE FUNCTION identity.run_question_state(p_run_id uuid) RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT CASE
    WHEN now_run.in_line AND EXISTS (SELECT 1 FROM core.work_item AS item WHERE item.run_id = now_run.run_id AND item.state = 'FAILED'
      AND item.terminal_reason IS DISTINCT FROM 'PRIVATE_CONTENT_ERASED') THEN 'RETURNED'
    WHEN core.run_uses_content_encryption(now_run.run_id) AND NOT core.run_private_content_is_live(now_run.run_id) THEN 'SERVED'
    WHEN core.run_is_leaving(now_run.run_id) THEN 'SERVED'
    WHEN now_run.in_line THEN 'WAITING'
    WHEN EXISTS (SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.run_id = now_run.run_id AND entry.action_kind = 'MODEL_CALL')
      OR EXISTS (SELECT 1 FROM ledger.call_prompt AS prompt WHERE prompt.run_id = now_run.run_id)
      OR EXISTS (SELECT 1 FROM core.work_item AS item WHERE item.run_id = now_run.run_id AND item.state IN ('DONE','FAILED')) THEN 'SERVED'
    ELSE 'STARTING' END
  FROM (SELECT last.run_id, (EXISTS (SELECT 1 FROM core.run_wait AS wait WHERE wait.run_id = last.run_id)
        AND NOT EXISTS (SELECT 1 FROM core.run_wait_start AS started WHERE started.run_id = last.run_id))
      OR EXISTS (SELECT 1 FROM core.run_line_return AS back WHERE back.run_id = last.run_id
        AND NOT EXISTS (SELECT 1 FROM core.run_line_restart AS again WHERE again.return_no = back.return_no)) AS in_line
    FROM (SELECT core.run_last_successor(p_run_id) AS run_id) AS last) AS now_run
$$;

-- HELD (also when it was held before), or GONE: the question is no longer kept, or the run is not the person's.
CREATE OR REPLACE FUNCTION identity.hold_run_question(p_owner uuid, p_saved_question_id uuid, p_run_id uuid) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_owner IS NULL OR p_saved_question_id IS NULL OR p_run_id IS NULL OR NOT identity.request_owner_matches(p_owner) THEN RETURN 'GONE'; END IF;
  PERFORM 1 FROM identity.saved_question AS question WHERE question.saved_question_id = p_saved_question_id AND question.owner_ref = p_owner
  FOR KEY SHARE;
  IF NOT FOUND
    OR (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1)
      IS DISTINCT FROM p_owner THEN
    RETURN 'GONE';
  END IF;
  INSERT INTO identity.waiting_question (run_id, saved_question_id, owner_ref) VALUES (p_run_id, p_saved_question_id, p_owner)
  ON CONFLICT (run_id) DO NOTHING;
  RETURN 'HELD';
END;
$$;

-- A JSON array of ids, as 0293's read of them.
CREATE OR REPLACE FUNCTION identity.read_away_questions(p_owner uuid) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT COALESCE(jsonb_agg(newest.saved_question_id ORDER BY newest.saved_question_id), '[]'::jsonb)
  FROM (SELECT DISTINCT ON (held.saved_question_id) held.saved_question_id, held.run_id FROM identity.waiting_question AS held
    WHERE held.owner_ref = p_owner AND identity.request_owner_matches(p_owner) ORDER BY held.saved_question_id, held.hold_no DESC) AS newest
  WHERE identity.run_question_state(newest.run_id) <> 'RETURNED'
$$;

-- [{owner_ref, saved_question_id}], oldest first, at most p_limit (1 to 100), of active accounts only, as 0293's read of them.
CREATE OR REPLACE FUNCTION identity.read_served_questions(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_QUESTION_LIMIT_INVALID';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('owner_ref', due.owner_ref, 'saved_question_id', due.saved_question_id) ORDER BY due.hold_no)
    FROM (SELECT newest.owner_ref, newest.saved_question_id, newest.hold_no
      FROM (SELECT DISTINCT ON (held.saved_question_id) held.saved_question_id, held.run_id, held.owner_ref, held.hold_no
        FROM identity.waiting_question AS held ORDER BY held.saved_question_id, held.hold_no DESC) AS newest
      JOIN identity."user" AS account ON account.owner_ref = newest.owner_ref AND account.state = 'active'
      WHERE identity.run_question_state(newest.run_id) = 'SERVED'
      ORDER BY newest.hold_no LIMIT p_limit) AS due), '[]'::jsonb);
END;
$$;

-- 0293's answer, {outcome, question_kept}. A run that is not back in line is 0293's to answer, under the same two locks. One that is back in
-- line is closed here with the person's own code: CANCELLED (a second press says the same), CLOSED when our own closing came first, NOT_FOUND
-- when its person deleted it, or is deleting it. Every start of it waits for the person's lock and then finds it gone from the line; the way back into the line
-- locks the run's own row there, so a run about to go back is read either before (STARTED) or after (taken back).
CREATE OR REPLACE FUNCTION identity.take_back_waiting_run(p_owner uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_run uuid;
  v_reason text;
BEGIN
  IF p_owner IS NULL OR p_run_id IS NULL OR NOT identity.request_owner_matches(p_owner)
    OR (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1)
      IS DISTINCT FROM p_owner THEN
    RETURN jsonb_build_object('outcome', 'NOT_FOUND', 'question_kept', false);
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('debateai.cost_envelope.person:' || p_owner::text, 0));
  -- The one that took its place, when it was admitted again: that is the one that is back in line.
  v_run := core.run_last_successor(p_run_id);
  PERFORM 1 FROM core.run_wait AS wait WHERE wait.run_id = v_run FOR UPDATE;
  IF core.run_is_leaving(v_run) THEN RETURN jsonb_build_object('outcome', 'NOT_FOUND', 'question_kept', false); END IF;
  IF NOT core.run_is_back_in_line(v_run) THEN RETURN identity.cancel_waiting_run(p_owner, p_run_id); END IF;
  IF core.run_uses_content_encryption(v_run) AND NOT core.run_private_content_is_live(v_run) THEN
    RETURN jsonb_build_object('outcome', 'NOT_FOUND', 'question_kept', false);
  END IF;
  INSERT INTO core.work_item (run_id, battery_row_id, node_set, command_key, state, terminal_reason, created_at_seq, failed_at)
  VALUES (v_run, 'Q1', '[]'::jsonb, 'S00:' || v_run::text || ':Q1', 'FAILED', 'RUN_SETUP_FAILED:CANCELLED_BY_PERSON',
    ledger.allocate_sequence(), pg_catalog.clock_timestamp())
  ON CONFLICT (command_key) DO NOTHING;
  SELECT item.terminal_reason INTO v_reason FROM core.work_item AS item WHERE item.run_id = v_run AND item.state = 'FAILED'
  ORDER BY item.created_at_seq DESC LIMIT 1;
  IF v_reason IS DISTINCT FROM 'RUN_SETUP_FAILED:CANCELLED_BY_PERSON' THEN
    RETURN jsonb_build_object('outcome', 'CLOSED', 'question_kept', false);
  END IF;
  RETURN jsonb_build_object('outcome', 'CANCELLED', 'question_kept', EXISTS (
    SELECT 1 FROM identity.waiting_question AS held WHERE held.owner_ref = p_owner AND core.run_last_successor(held.run_id) = v_run
      AND NOT EXISTS (SELECT 1 FROM identity.waiting_question AS later
        WHERE later.saved_question_id = held.saved_question_id AND later.hold_no > held.hold_no)));
END;
$$;

-- 10. Grants -------------------------------------------------------------------------------------------------------------------------
-- The tables are nobody's: the functions, which keep the migration's owner, are their only doors. The writer, the count, the way back in line
-- and the restarts are the system logins' alone (0130's cross-account marker, the runner's too); the reads and the view are the API's, and
-- answer a request only about its own person's run, as do the start (0279's rule), the Cancel and the kept questions; the questions that have
-- served, of every account, are the marker's alone. How long an AI has been away names no person, and is read
-- by who may read its last check (0040).
REVOKE ALL ON core.run_ais_wait, core.run_line_return, core.run_line_restart, core.run_in_line_v
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.record_run_ais_wait(uuid,text,timestamptz)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.run_waits_for_ais(uuid)
  FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.count_ais_wait(timestamptz)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.provider_absent_since(text)
  FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.run_is_back_in_line(uuid)
  FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.return_run_to_line(uuid,uuid,text,timestamptz)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.start_returned_run(uuid,timestamptz,text,bigint)
  FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.runs_restarted_since(timestamptz)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.take_back_waiting_run(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.hold_run_question(uuid,uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.read_away_questions(uuid)
  FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.run_is_leaving(uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.run_last_successor(uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.run_question_state(uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION identity.read_served_questions(integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION core.record_run_ais_wait(uuid,text,timestamptz) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.run_waits_for_ais(uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION core.count_ais_wait(timestamptz) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.provider_absent_since(text) TO debateai_runtime;
GRANT SELECT ON core.run_in_line_v TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION core.run_is_back_in_line(uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION core.return_run_to_line(uuid,uuid,text,timestamptz) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION core.start_returned_run(uuid,timestamptz,text,bigint) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION core.runs_restarted_since(timestamptz) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.take_back_waiting_run(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.hold_run_question(uuid,uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.read_away_questions(uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.read_served_questions(integer) TO debateai_rls_all_accounts;

-- 11. What this step promises, checked when it applies: definers with a pinned path, whose owner may read the line and write the rows; no role
-- reads or writes the tables themselves; each function for the marker alone or the API's login alone, how long an AI has been away for the
-- shared runtime role and the logins that hold it; the view read with the reader's own rights, by the API's login alone.
DO $waiting_for_ais$
DECLARE
  v_name text;
  v_role text;
  v_table text;
  v_owner oid;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['core.record_run_ais_wait(uuid,text,timestamptz)', 'core.run_waits_for_ais(uuid)', 'core.count_ais_wait(timestamptz)',
    'core.run_is_back_in_line(uuid)', 'core.return_run_to_line(uuid,uuid,text,timestamptz)', 'core.start_returned_run(uuid,timestamptz,text,bigint)',
    'core.runs_restarted_since(timestamptz)', 'core.run_is_leaving(uuid)', 'core.run_last_successor(uuid)', 'identity.run_question_state(uuid)',
    'identity.hold_run_question(uuid,uuid,uuid)', 'identity.read_away_questions(uuid)', 'identity.read_served_questions(integer)',
    'identity.take_back_waiting_run(uuid,uuid)'] LOOP
    SELECT p.proowner INTO v_owner FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
      AND p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog'];
    IF NOT FOUND
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_ais_wait', 'SELECT,INSERT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_line_return', 'SELECT,INSERT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_line_restart', 'SELECT,INSERT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_wait', 'INSERT,UPDATE')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_wait_start', 'INSERT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_wait_reason', 'INSERT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.work_item', 'SELECT,INSERT,DELETE')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_supersession', 'SELECT')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.waiting_question', 'SELECT,INSERT')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.cancel_waiting_run(uuid,uuid)', 'EXECUTE')
      OR NOT pg_catalog.has_table_privilege(v_owner, 'core.run_in_line_v', 'SELECT')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.record_run_handover(uuid,text,bigint)', 'EXECUTE')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.run_is_dig(uuid)', 'EXECUTE')
      OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.request_owner_matches(uuid)', 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_FOR_AIS_0294_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE')
        <> (v_role = CASE WHEN v_name IN ('core.run_waits_for_ais(uuid)', 'core.run_is_back_in_line(uuid)',
          'core.start_returned_run(uuid,timestamptz,text,bigint)', 'identity.hold_run_question(uuid,uuid,uuid)',
          'identity.read_away_questions(uuid)', 'identity.take_back_waiting_run(uuid,uuid)') THEN 'debateai_billing_runtime'
          WHEN v_name IN ('core.run_is_leaving(uuid)', 'core.run_last_successor(uuid)', 'identity.run_question_state(uuid)') THEN '' ELSE 'debateai_rls_all_accounts' END) THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_FOR_AIS_0294_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure('core.provider_absent_since(text)')
      AND p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog'] AND pg_catalog.has_table_privilege(p.proowner, 'core.provider_probe', 'SELECT')
      AND (SELECT pg_catalog.array_agg(DISTINCT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(a.grantee)::text END)
        FROM pg_catalog.aclexplode(p.proacl) AS a WHERE a.grantee <> p.proowner) = ARRAY['debateai_runtime']) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_FOR_AIS_0294_DRIFT';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class AS c WHERE c.oid = 'core.run_in_line_v'::pg_catalog.regclass AND c.relkind = 'v'
      AND c.reloptions = ARRAY['security_invoker=true']) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_FOR_AIS_0294_DRIFT';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    FOREACH v_table IN ARRAY ARRAY['core.run_ais_wait', 'core.run_line_return', 'core.run_line_restart'] LOOP
      IF pg_catalog.has_table_privilege(v_role, v_table, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_FOR_AIS_0294_DRIFT';
      END IF;
    END LOOP;
    IF pg_catalog.has_table_privilege(v_role, 'core.run_in_line_v', 'SELECT') <> (v_role = 'debateai_billing_runtime') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='WAITING_FOR_AIS_0294_DRIFT';
    END IF;
  END LOOP;
END
$waiting_for_ais$;
