-- 0261 · The end of a debate that cannot continue (migrations/lineage/README.md "The end of a debate that cannot continue (0261)").
--
-- Plain words. A debate or a dig that stopped on our side, after its person's two Continues failed, waits for the team's Reopen (0257),
-- and its page says it goes on by itself once fixed. Some never will: the fault cannot be fixed for it, or its five Reopens are used.
-- Nothing ended the wait, so the page promised for ever. From this step:
--   - the Owner, or a member the Owner allowed to read AI work while the server offers that reading (0242's rule, as Reopen), presses
--     "End: cannot be continued" on such a debate or dig, with one reason from a short fixed list; each press that ends one has its audit
--     row in the same transaction (0085's change, GRANT, reason SECURITY_RESPONSE, reference "failed-run-end:<run>", with the
--     independent alert), checked to stand before the press is answered; a refused press writes nothing. It drops a Reopen that waits
--     for room in the person's month;
--   - End is final: an ended debate or dig is never re-opened. 0168's core.continue_failed_run, which the person's Continue, the team's
--     Reopen and the waiting press's sweep all call, refuses it (NOT_CONTINUABLE), and 0257's press refuses it before anything else
--     (ENDED), a press that would wait for room included;
--   - at End the site takes over the whole debate, as an upload's set-aside does: in the same transaction as the End row, 0123's waiver of the
--     run (a new reason, RUN_ENDED) and a row of its own in ledger.run_end_waiver, which 0168's bound reads as "everything this run spent".
--     Every reader of a person's windows, of a funded person's grant, of the team's pot and of the failed page's quota line already leaves a
--     waived run's charges out up to that bound: every charge of the run whatever its kind, a web search with no attempt id included, and its
--     charges before Start (the paths its person picked from the list among them). The site's day still counts them: the money was spent.
--     Neither row goes with the debate's deletion (ids and times only), so deleting an ended debate gives nothing back to the month. Step 2's
--     clarifying questions have no link to a debate and stay counted;
--   - the person's page reads whether their own debate or dig was ended, and whether their account is closing, so a closing account
--     never reads "continues by itself";
--   - a person who ticked "Email me when it has finished" (0257) gets one email that it cannot be continued, claimed here and then read
--     and settled by 0257's own functions, never for a debate deleted (its tick goes with it) or an account that is not active;
--   - the wait ends by itself, exactly as a press would but with its own reason and no member, and with a team alarm row written in the
--     same transaction (0258's core.record_team_alarm): when the fifth team Reopen of a work item failed (FIFTH_REOPEN_FAILED), and when
--     it still waits once all its failure rows are past 12 months, the age at which 0257's retire sweep deletes them (WAITED_A_YEAR), so no
--     page promises for ever. Nothing ends only because time passed: a debate with no failure row is never ended by the year;
--   - the team's list also shows a debate or dig that failed before failure rows were written (0254) and waits for the team, so it can
--     be reopened or ended like any other.
--
--   core.run_end   one row per ended debate or dig: its newest work item, when, by whom (TEAM with the staff member and the audit operation,
--                  or the site: FIFTH_REOPEN, YEAR) and one reason code. Never changed; it goes with the debate (its run's attestation
--                  secret, which every deletion of a debate removes, as 0257's tick).
--   ledger.run_end_waiver   one row per ended run, its id and when: the give-back that stays after the debate's deletion, as 0123's waiver.
--
-- The team (debateai_billing_runtime, through the staff door, owned by debateai_staff_security_owner):
--   staff.end_failed_run(context, token, run, seen_reason, not_ours, reason, operation, alert, offered)   the press.
-- The API's sweeps (its system login outside any request: the cross-account marker):
--   core.end_waiting_runs(limit, not_ours)   the ends by themselves; identity.claim_ended_mails(limit)   the email's claims.
-- The person (debateai_billing_runtime, the API's request login inside the person's own request):
--   core.read_failed_run_end(owner, run)     ended, and whether the account is closing.
-- The export worker: identity.read_data_export_run_ends(export, worker), each end of the account's debates, never the staff member.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
--   drained         it changes earlier objects in place, each declared as an amendment of the postconditions that digest it: 0123's CHECK
--                   on ledger.model_spend_waiver's reason (RUN_ENDED added), 0168's core.continue_failed_run (it refuses an ended debate;
--                   0165's and 0168's digests both pin it) and ledger.spend_waived_until (an ended run's bound is everything), each word
--                   for word with one clause, and 0257's core.failed_run_facts_internal (its end), core.failed_tasks_list_internal (an
--                   ended debate no longer waits; a waiting debate with no failure row is listed) and core.reopen_failed_run_internal
--                   (ENDED, first). The release before would re-open an ended debate, so the step is applied only in a stopped upload,
--                   never beside it. Everything else is new: two tables and seven functions the release before never reads, writes or
--                   calls.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no login has any right on the new tables; they are written and read only through the definers below.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION, DROP TRIGGER IF EXISTS before
-- CREATE TRIGGER on its own table, and core.install_truncate_guard (idempotent, 0056).

-- 1. The ends ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS core.run_end (
  run_id uuid NOT NULL,
  work_item_id uuid NOT NULL,
  ended_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  -- TEAM: a press, with who pressed and its audit operation. FIFTH_REOPEN, YEAR: the site, on the API's sweep, with no member.
  ended_by text NOT NULL CONSTRAINT run_end_ended_by_check CHECK (ended_by IN ('TEAM','FIFTH_REOPEN','YEAR')),
  staff_id uuid,
  operation_id uuid,
  reason text NOT NULL CONSTRAINT run_end_reason_check
    CHECK (reason IN ('NO_FIX','RECORD_BROKEN','MODEL_GONE','SETTINGS_GONE','TEAM_DECISION','FIFTH_REOPEN_FAILED','WAITED_A_YEAR')),
  CONSTRAINT run_end_pkey PRIMARY KEY (run_id),
  CONSTRAINT run_end_operation_once UNIQUE (operation_id),
  CONSTRAINT run_end_shape CHECK ((ended_by = 'TEAM') = (staff_id IS NOT NULL) AND (staff_id IS NULL) = (operation_id IS NULL)
    AND (ended_by = 'TEAM') = (reason IN ('NO_FIX','RECORD_BROKEN','MODEL_GONE','SETTINGS_GONE','TEAM_DECISION'))
    AND (ended_by = 'FIFTH_REOPEN') = (reason = 'FIFTH_REOPEN_FAILED') AND (ended_by = 'YEAR') = (reason = 'WAITED_A_YEAR')),
  -- The debate's deletion removes its attestation secret when it marks the run, and its end with it.
  CONSTRAINT run_end_secret_fk FOREIGN KEY (run_id) REFERENCES core.run_content_attestation_secret(run_id) ON DELETE CASCADE
);
SELECT core.install_truncate_guard('core.run_end');

-- An end is never changed; a row goes only with its debate (the cascade of its attestation secret's deletion).
CREATE OR REPLACE FUNCTION core.guard_run_end() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_catalog.pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='RUN_END_FINAL';
END
$$;
DROP TRIGGER IF EXISTS guard_run_end ON core.run_end;
CREATE TRIGGER guard_run_end BEFORE UPDATE OR DELETE ON core.run_end
FOR EACH ROW EXECUTE FUNCTION core.guard_run_end();

-- 1a. What End gave back, kept beside 0123's waiver ----------------------------------------------------------------------------------
-- One row per ended run: its id and when. 0168's bound (restated below) reads it as "everything this run spent is the site's", so every
-- person reader leaves the run's charges out through 0123's waiver, whatever the run did before (an upload's set-aside and its Continue
-- included). Ids and times only; insert-only, as 0123's waiver; no foreign key, so the debate's deletion leaves it, as it leaves the
-- waivers: deleting an ended debate puts nothing back into the person's month.
CREATE TABLE IF NOT EXISTS ledger.run_end_waiver (
  run_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  CONSTRAINT run_end_waiver_pkey PRIMARY KEY (run_id)
);
SELECT core.install_truncate_guard('ledger.run_end_waiver');
DROP TRIGGER IF EXISTS reject_mutation ON ledger.run_end_waiver;
CREATE TRIGGER reject_mutation BEFORE UPDATE OR DELETE ON ledger.run_end_waiver
FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

-- 1b. 0123's waiver, with End's reason -------------------------------------------------------------------------------------------------
-- 0123's closed list of reasons, with RUN_ENDED added: a debate the team ended (or that ended by itself) is the site's, as a set-aside is.
-- Every stored row keeps its reason; the other four are unchanged.
ALTER TABLE ledger.model_spend_waiver DROP CONSTRAINT IF EXISTS model_spend_waiver_reason_closed;
ALTER TABLE ledger.model_spend_waiver ADD CONSTRAINT model_spend_waiver_reason_closed CHECK (
    reason IN ('BACKSTOP', 'OWNER_STOPPED', 'SETTINGS_VERSION_UNSUPPORTED', 'RELEASE_NOT_SERVED', 'RUN_ENDED'));

-- 2. 0168's bound, restated ----------------------------------------------------------------------------------------------------
-- 0168's, with one clause added: a run that was ended (its row in ledger.run_end_waiver) has everything it spent before 'infinity' given
-- back, whatever it did before (a set-aside's Continue included). Every person reader asks it beside 0123's waiver, which End writes too.
-- Same signature, language, owner, definer, path and grants.
CREATE OR REPLACE FUNCTION ledger.spend_waived_until(p_run_id uuid) RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM ledger.model_spend_waiver AS waiver WHERE waiver.run_id = p_run_id) THEN '-infinity'::timestamptz
    WHEN EXISTS (SELECT 1 FROM ledger.run_end_waiver AS ended WHERE ended.run_id = p_run_id) THEN 'infinity'::timestamptz
    WHEN NOT EXISTS (SELECT 1 FROM ledger.set_aside_continue AS continued WHERE continued.run_id = p_run_id) THEN 'infinity'::timestamptz
    WHEN EXISTS (SELECT 1 FROM (SELECT item.state, item.terminal_reason FROM core.work_item AS item WHERE item.run_id = p_run_id
        ORDER BY item.created_at_seq DESC LIMIT 1) AS newest
      WHERE newest.state = 'FAILED'
        AND (newest.terminal_reason LIKE 'RUN_SET_ASIDE:%' OR newest.terminal_reason LIKE 'RUNNER_EXECUTION_FAILED:RUN_SET_ASIDE:%')) THEN 'infinity'::timestamptz
    ELSE (SELECT max(continued.continued_at) FROM ledger.set_aside_continue AS continued WHERE continued.run_id = p_run_id)
  END
$$;

-- 3. 0168's core.continue_failed_run, restated -------------------------------------------------------------------------------------
-- 0168's, with one clause added: an ended debate is NOT_CONTINUABLE. The person's Continue, the team's Reopen (0257) and the waiting
-- press's sweep all re-open through it, so End is final in the database whoever asks. Same signature, language, owner, definer, path
-- and grants.
CREATE OR REPLACE FUNCTION core.continue_failed_run(p_owner uuid, p_run_id uuid, p_to_release_key text, p_to_register_version bigint) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_item core.work_item%ROWTYPE;
  v_release text;
  v_version bigint;
  v_current text;
  v_hop integer;
  v_set_aside boolean;
  v_reopen integer;
BEGIN
  IF p_owner IS NULL OR p_run_id IS NULL OR (p_to_release_key IS NULL) <> (p_to_register_version IS NULL)
    OR (p_to_release_key IS NOT NULL AND p_to_release_key !~ '^r[1-9][0-9]*-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_CONTINUE_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || p_run_id::text, 0));
  IF (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1)
    IS DISTINCT FROM p_owner THEN
    RETURN 'NOT_OWNED';
  END IF;
  SELECT * INTO v_item FROM core.work_item AS item WHERE item.run_id = p_run_id ORDER BY item.created_at_seq DESC LIMIT 1 FOR UPDATE;
  IF v_item.work_item_id IS NULL THEN RETURN 'NOT_FAILED'; END IF;
  IF v_item.state IN ('READY','CLAIMED')
    AND EXISTS (SELECT 1 FROM core.work_item_reopen AS reopen WHERE reopen.work_item_id = v_item.work_item_id) THEN
    RETURN 'CONTINUING';
  END IF;
  IF v_item.state <> 'FAILED' THEN RETURN 'NOT_FAILED'; END IF;
  v_set_aside := COALESCE(v_item.terminal_reason LIKE 'RUN_SET_ASIDE:%' OR v_item.terminal_reason LIKE 'RUNNER_EXECUTION_FAILED:RUN_SET_ASIDE:%', false);
  v_release := identity.run_release_now(p_run_id);
  IF v_item.settled_attempt_id IS NOT NULL OR v_item.terminal_reason LIKE 'RUN_SETUP_FAILED:%'
    OR v_item.terminal_reason IN ('PATHS_SET_MISSING', 'START_MENU_INVALID', 'PATHS_OVER_RECEIPT')
    OR (v_set_aside AND (p_to_release_key IS NULL OR v_release IS NOT DISTINCT FROM p_to_release_key))
    OR (core.run_uses_content_encryption(p_run_id) AND NOT core.run_private_content_is_live(p_run_id))
    OR COALESCE((SELECT event.kind = 'PAUSED' FROM identity.run_pause_event AS event WHERE event.run_id = p_run_id
      ORDER BY event.event_no DESC LIMIT 1), false)
    OR EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.run_id = p_run_id) THEN
    RETURN 'NOT_CONTINUABLE';
  END IF;
  IF p_to_release_key IS NOT NULL THEN
    SELECT current_release.release_key INTO v_current FROM core.read_current_release() AS current_release;
    IF v_current IS DISTINCT FROM p_to_release_key THEN RETURN 'NOT_CURRENT'; END IF;
    IF NOT COALESCE(register.settings_version_passed(p_to_release_key, p_to_register_version), false) THEN RETURN 'VERSION_NOT_PASSED'; END IF;
    v_version := identity.run_settings_version_now(p_run_id);
    IF v_release IS DISTINCT FROM p_to_release_key THEN
      SELECT COALESCE(max(moved.hop), 0) + 1 INTO v_hop FROM identity.run_handover AS moved WHERE moved.run_id = p_run_id;
      INSERT INTO identity.run_handover (run_id, hop, from_release_key, from_register_version, to_release_key, to_register_version)
      VALUES (p_run_id, v_hop, v_release, v_version, p_to_release_key, p_to_register_version);
    END IF;
  END IF;
  UPDATE core.work_item AS item SET state = 'CLAIMED', terminal_reason = NULL, claimed_by = 'continue', claim_deadline = pg_catalog.clock_timestamp()
  WHERE item.work_item_id = v_item.work_item_id AND item.state = 'FAILED';
  SELECT COALESCE(max(reopen.reopen_no), 0) + 1 INTO v_reopen FROM core.work_item_reopen AS reopen WHERE reopen.work_item_id = v_item.work_item_id;
  INSERT INTO core.work_item_reopen (work_item_id, reopen_no, run_id) VALUES (v_item.work_item_id, v_reopen, p_run_id);
  IF v_set_aside THEN
    INSERT INTO ledger.set_aside_continue (work_item_id, reopen_no, run_id) VALUES (v_item.work_item_id, v_reopen, p_run_id);
  END IF;
  RETURN 'RECORDED';
END;
$$;

-- 4. 0257's facts, list and press, restated ---------------------------------------------------------------------------------------
-- 0257's facts, with one key added: the debate's end (when, by whom, the staff member of a press, and its reason), or null. Ids, codes
-- and times only.
CREATE OR REPLACE FUNCTION core.failed_run_facts_internal(p_run_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_owner uuid;
  v_item core.work_item%ROWTYPE;
  v_continue jsonb;
  v_root uuid;
  v_erased boolean;
  v_account text;
BEGIN
  SELECT item.* INTO v_item FROM core.work_item AS item WHERE item.run_id = p_run_id ORDER BY item.created_at_seq DESC LIMIT 1;
  IF v_item.work_item_id IS NULL THEN RETURN NULL; END IF;
  SELECT event.owner_ref INTO v_owner FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1;
  v_erased := EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS tombstone WHERE tombstone.run_id = p_run_id);
  v_account := CASE
    WHEN v_owner IS NULL OR NOT EXISTS (SELECT 1 FROM identity."user" AS identity_user WHERE identity_user.owner_ref = v_owner
      AND identity_user.state = 'active') THEN 'CLOSED'
    WHEN EXISTS (SELECT 1 FROM identity."user" AS identity_user
      JOIN identity.account_erasure_request AS closing ON closing.user_id = identity_user.user_id AND closing.cancelled_at IS NULL
      WHERE identity_user.owner_ref = v_owner) THEN 'CLOSING'
    ELSE 'ACTIVE' END;
  v_continue := CASE WHEN v_owner IS NULL THEN NULL ELSE core.read_run_continue(v_owner, p_run_id) END;
  SELECT found.root_run_id INTO v_root FROM ledger.ai_cost_roots(ARRAY[p_run_id]) AS found;
  RETURN pg_catalog.jsonb_build_object(
    'run_id', p_run_id, 'owner_ref', v_owner, 'debate_run_id', COALESCE(v_root, p_run_id), 'dig', COALESCE(v_root, p_run_id) <> p_run_id,
    'erased', v_erased, 'account', v_account,
    'work_item_id', v_item.work_item_id,
    'state', CASE WHEN v_item.state IN ('READY','CLAIMED') THEN 'OPEN' ELSE v_item.state END,
    'terminal_reason', v_item.terminal_reason,
    'failed_at', CASE WHEN v_item.state = 'FAILED' THEN v_item.failed_at END,
    'texts_kept_until', CASE WHEN v_item.state = 'FAILED' AND v_item.failed_at IS NOT NULL
      THEN v_item.failed_at + identity.failed_debate_passage_hold() END,
    'content_live', COALESCE((v_continue->>'content_live')::boolean, false),
    'waived', COALESCE((v_continue->>'waived')::boolean, false),
    'settled', v_item.settled_attempt_id IS NOT NULL,
    'paused', COALESCE((v_continue->>'paused')::boolean, false),
    'reopened', COALESCE((v_continue->>'reopened')::boolean, false),
    'failed_continues', COALESCE((v_continue->>'failed_continues')::integer, 0),
    'team_presses', (SELECT pg_catalog.count(*)::integer FROM core.team_reopen AS press WHERE press.work_item_id = v_item.work_item_id
      AND press.state IN ('REOPENED','WAITING')),
    'reopens', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('press_no', press.press_no,
        'work_item_id', press.work_item_id, 'pressed_at', press.pressed_at, 'staff_id', press.staff_id, 'state', press.state,
        'reopen_no', press.reopen_no, 'reopened_at', press.reopened_at, 'room_expected_at', press.room_expected_at,
        'dropped_reason', press.dropped_reason) ORDER BY press.press_no DESC)
      FROM (SELECT * FROM core.team_reopen AS newest WHERE newest.run_id = p_run_id ORDER BY newest.press_no DESC LIMIT 20) AS press), '[]'::jsonb),
    'finished_mail', EXISTS (SELECT 1 FROM identity.finished_mail_wish AS wish WHERE wish.run_id = p_run_id AND wish.outcome IS NULL),
    'end', (SELECT pg_catalog.jsonb_build_object('ended_at', ended.ended_at, 'ended_by', ended.ended_by, 'staff_id', ended.staff_id,
        'reason', ended.reason) FROM core.run_end AS ended WHERE ended.run_id = p_run_id));
END
$$;

-- 0257's list, with two clauses added: an ended debate no longer waits, so it is listed only by its failures in the chosen days; and a
-- debate or dig that waits for the team (its newest work item FAILED, its person's two Continues used) but has no failure row, because it
-- failed before 0254 wrote them, is listed too, whatever the days, dated by its newest re-open (failure rows are joined, not required).
CREATE OR REPLACE FUNCTION core.failed_tasks_list_internal(p_days integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_from timestamptz;
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FAILED_TASKS_INPUT_INVALID'; END IF;
  v_from := pg_catalog.date_trunc('day', pg_catalog.clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - pg_catalog.make_interval(days => p_days - 1);
  RETURN COALESCE((
    SELECT pg_catalog.jsonb_agg(COALESCE(core.failed_run_facts_internal(listed.run_id) - 'owner_ref',
        pg_catalog.jsonb_build_object('run_id', listed.run_id)) || pg_catalog.jsonb_build_object(
        'newest_failure_at', listed.newest,
        'failures', (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('failure_no', failure.failure_no,
            'work_item_id', failure.work_item_id, 'failed_at', failure.failed_at, 'outcome', failure.outcome, 'code', failure.code,
            'step', failure.step, 'path_ref', failure.path_ref, 'call_site_key', failure.call_site_key, 'place', failure.place,
            'mail_state', mail.state, 'mail_skipped_reason', mail.skipped_reason) ORDER BY failure.failure_no DESC)
          FROM (SELECT * FROM core.run_failure AS recent WHERE recent.run_id = listed.run_id
              AND recent.failed_at >= pg_catalog.clock_timestamp() - interval '12 months'
            ORDER BY recent.failure_no DESC LIMIT 30) AS failure
            LEFT JOIN core.run_failure_mail AS mail ON mail.run_id = failure.run_id AND mail.failure_no = failure.failure_no))
      ORDER BY listed.newest DESC, listed.run_id)
    FROM (
      SELECT candidate.run_id, COALESCE(pg_catalog.max(failure.failed_at),
          (SELECT pg_catalog.max(reopen.reopened_at) FROM core.work_item_reopen AS reopen WHERE reopen.run_id = candidate.run_id)) AS newest
      FROM (
        SELECT recent.run_id FROM core.run_failure AS recent WHERE recent.failed_at >= v_from
        UNION
        SELECT waiting.run_id FROM core.team_reopen AS waiting WHERE waiting.state = 'WAITING'
        UNION
        SELECT kept.run_id FROM core.run_failure AS kept
        WHERE kept.failed_at >= pg_catalog.clock_timestamp() - interval '12 months'
          AND NOT EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.run_id = kept.run_id)
          AND EXISTS (SELECT 1 FROM (SELECT item.state, item.work_item_id FROM core.work_item AS item WHERE item.run_id = kept.run_id
              ORDER BY item.created_at_seq DESC LIMIT 1) AS newest
            WHERE newest.state = 'FAILED'
              AND (SELECT pg_catalog.count(*) FROM core.work_item_reopen AS reopen WHERE reopen.work_item_id = newest.work_item_id) >= 2)
        UNION
        SELECT bare.run_id FROM (SELECT DISTINCT ON (item.run_id) item.run_id, item.state, item.work_item_id FROM core.work_item AS item
            WHERE item.run_id IN (SELECT reopen.run_id FROM core.work_item_reopen AS reopen GROUP BY reopen.run_id, reopen.work_item_id
              HAVING pg_catalog.count(*) >= 2)
            ORDER BY item.run_id, item.created_at_seq DESC) AS bare
        WHERE bare.state = 'FAILED'
          AND NOT EXISTS (SELECT 1 FROM core.run_failure AS recorded WHERE recorded.run_id = bare.run_id)
          AND NOT EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.run_id = bare.run_id)
          AND (SELECT pg_catalog.count(*) FROM core.work_item_reopen AS reopen WHERE reopen.work_item_id = bare.work_item_id) >= 2
      ) AS candidate
        LEFT JOIN core.run_failure AS failure ON failure.run_id = candidate.run_id
      GROUP BY candidate.run_id
      HAVING COALESCE(pg_catalog.max(failure.failed_at),
          (SELECT pg_catalog.max(reopen.reopened_at) FROM core.work_item_reopen AS reopen WHERE reopen.run_id = candidate.run_id)) IS NOT NULL
      ORDER BY newest DESC, candidate.run_id
      LIMIT 200) AS listed), '[]'::jsonb);
END
$$;

-- 0257's press, with one clause added: an ended debate is refused first (ENDED), before a press could wait for room.
CREATE OR REPLACE FUNCTION core.reopen_failed_run_internal(p_run_id uuid, p_seen_reason text, p_operation uuid, p_staff uuid,
  p_wait boolean, p_room_expected_at timestamptz, p_to_release_key text, p_to_register_version bigint, p_bulk boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_facts jsonb;
  v_blocked text;
  v_press integer;
  v_outcome text;
  v_reopen integer;
BEGIN
  IF p_run_id IS NULL OR p_seen_reason IS NULL OR p_operation IS NULL OR p_staff IS NULL OR p_wait IS NULL OR p_bulk IS NULL
    OR (p_to_release_key IS NULL) <> (p_to_register_version IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FAILED_RUN_REOPEN_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core:team-reopen:' || p_run_id::text, 0));
  SELECT press.press_no INTO v_press FROM core.team_reopen AS press WHERE press.operation_id = p_operation;
  IF FOUND THEN RETURN pg_catalog.jsonb_build_object('outcome', 'ALREADY', 'press_no', v_press, 'reopen_no', NULL, 'why', NULL); END IF;
  v_facts := core.failed_run_facts_internal(p_run_id);
  IF v_facts IS NULL THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_FAILED', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL); END IF;
  IF EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.run_id = p_run_id) THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'ENDED', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
  END IF;
  IF v_facts->>'state' = 'OPEN' OR EXISTS (SELECT 1 FROM core.team_reopen AS waiting WHERE waiting.run_id = p_run_id AND waiting.state = 'WAITING') THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'RUNNING', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
  END IF;
  IF v_facts->>'state' <> 'FAILED' THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_FAILED', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL); END IF;
  IF v_facts->>'terminal_reason' IS DISTINCT FROM p_seen_reason THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'CHANGED', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
  END IF;
  v_blocked := core.failed_run_blocked_internal(v_facts);
  IF v_blocked IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_CONTINUABLE', 'press_no', NULL, 'reopen_no', NULL, 'why', v_blocked);
  END IF;
  IF (v_facts->>'failed_continues')::integer < 2 THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'CAN_CONTINUE', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
  END IF;
  IF (v_facts->>'team_presses')::integer >= 5 THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'USED_UP', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
  END IF;
  IF p_bulk THEN
    -- One lock for every "Reopen all" press, held to its commit: two members pressing at once start at most 20 together.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core:team-reopen-all', 0));
    IF (SELECT pg_catalog.count(*) FROM core.team_reopen AS recent WHERE recent.state IN ('REOPENED','WAITING')
        AND recent.pressed_at > pg_catalog.clock_timestamp() - interval '1 minute') >= 20 THEN
      RETURN pg_catalog.jsonb_build_object('outcome', 'BULK_FULL', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
    END IF;
  END IF;
  IF NOT p_wait THEN
    v_outcome := core.continue_failed_run((v_facts->>'owner_ref')::uuid, p_run_id, p_to_release_key, p_to_register_version);
    IF v_outcome IN ('NOT_CURRENT', 'VERSION_NOT_PASSED') THEN
      RETURN pg_catalog.jsonb_build_object('outcome', 'SWITCHING', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
    ELSIF v_outcome = 'CONTINUING' THEN
      RETURN pg_catalog.jsonb_build_object('outcome', 'RUNNING', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
    ELSIF v_outcome = 'NOT_FAILED' THEN
      RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_FAILED', 'press_no', NULL, 'reopen_no', NULL, 'why', NULL);
    ELSIF v_outcome <> 'RECORDED' THEN
      RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_CONTINUABLE', 'press_no', NULL, 'reopen_no', NULL, 'why', 'NOT_CONTINUABLE');
    END IF;
    SELECT pg_catalog.max(reopen.reopen_no) INTO v_reopen FROM core.work_item_reopen AS reopen
    WHERE reopen.work_item_id = (v_facts->>'work_item_id')::uuid;
  END IF;
  SELECT COALESCE(pg_catalog.max(press.press_no), 0) + 1 INTO v_press FROM core.team_reopen AS press WHERE press.run_id = p_run_id;
  INSERT INTO core.team_reopen (run_id, press_no, work_item_id, staff_id, operation_id, state, reopen_no, reopened_at, room_expected_at)
  VALUES (p_run_id, v_press, (v_facts->>'work_item_id')::uuid, p_staff, p_operation, CASE WHEN p_wait THEN 'WAITING' ELSE 'REOPENED' END,
    v_reopen, CASE WHEN p_wait THEN NULL ELSE pg_catalog.clock_timestamp() END, CASE WHEN p_wait THEN p_room_expected_at END);
  RETURN pg_catalog.jsonb_build_object('outcome', CASE WHEN p_wait THEN 'WAITING' ELSE 'REOPENED' END, 'press_no', v_press,
    'reopen_no', v_reopen, 'why', NULL);
END
$$;

-- 5. The end (one debate, under its own locks) ----------------------------------------------------------------------------------
-- Ends one debate or dig whose stop is ours (core.run_stop_is_ours with the API's lists as p_not_ours) and whose person's two Continues
-- failed, under 0257's lock and 0134's lock (the order 0257's press takes them), its newest work item held as 0168's re-open holds it, so
-- a Continue or a Reopen waiting on either reads the end. p_seen_reason: the terminal reason the caller judged. p_ended_by TEAM with the
-- staff member and the operation and one of the team's five reasons; FIFTH_REOPEN with FIFTH_REOPEN_FAILED, YEAR with WAITED_A_YEAR, no
-- member. A waiting press is dropped; the run is given back (0123's waiver with the reason RUN_ENDED, kept as it is when an upload's
-- set-aside wrote one first, and ledger.run_end_waiver, which makes 0168's bound everything the run spent); the end is written.
-- {outcome, why}:
--   ENDED                       done;
--   ALREADY                     this operation was recorded already: nothing twice;
--   ALREADY_ENDED               it was ended before;
--   RUNNING                     its newest work item runs;
--   NOT_FAILED                  it finished, or there is nothing to end;
--   CHANGED                     its terminal reason is not the one the caller judged;
--   NOT_CONTINUABLE (why)       NOT_OURS, GONE, ACCOUNT, NOT_CONTINUABLE (0257's rule): its page never promised to go on;
--   CAN_CONTINUE                its person may still press Continue.
-- Refuses (22023) a missing value or a reason that is not its kind's.
CREATE OR REPLACE FUNCTION core.end_failed_run_internal(p_run_id uuid, p_seen_reason text, p_not_ours text[], p_reason text, p_ended_by text,
  p_operation uuid, p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_facts jsonb;
  v_blocked text;
  v_item uuid;
BEGIN
  IF p_run_id IS NULL OR p_seen_reason IS NULL OR p_not_ours IS NULL OR p_reason IS NULL OR p_ended_by IS NULL
    OR p_ended_by NOT IN ('TEAM','FIFTH_REOPEN','YEAR') OR (p_ended_by = 'TEAM') <> (p_staff IS NOT NULL) OR (p_staff IS NULL) <> (p_operation IS NULL)
    OR p_reason <> (CASE p_ended_by WHEN 'FIFTH_REOPEN' THEN 'FIFTH_REOPEN_FAILED' WHEN 'YEAR' THEN 'WAITED_A_YEAR' ELSE p_reason END)
    OR (p_ended_by = 'TEAM' AND p_reason NOT IN ('NO_FIX','RECORD_BROKEN','MODEL_GONE','SETTINGS_GONE','TEAM_DECISION')) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FAILED_RUN_END_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core:team-reopen:' || p_run_id::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || p_run_id::text, 0));
  IF p_operation IS NOT NULL AND EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.operation_id = p_operation) THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'ALREADY', 'why', NULL);
  END IF;
  IF EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.run_id = p_run_id) THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'ALREADY_ENDED', 'why', NULL);
  END IF;
  SELECT item.work_item_id INTO v_item FROM core.work_item AS item WHERE item.run_id = p_run_id ORDER BY item.created_at_seq DESC LIMIT 1 FOR UPDATE;
  v_facts := core.failed_run_facts_internal(p_run_id);
  IF v_facts IS NULL THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_FAILED', 'why', NULL); END IF;
  IF v_facts->>'state' = 'OPEN' THEN RETURN pg_catalog.jsonb_build_object('outcome', 'RUNNING', 'why', NULL); END IF;
  IF v_facts->>'state' <> 'FAILED' THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_FAILED', 'why', NULL); END IF;
  IF v_facts->>'terminal_reason' IS DISTINCT FROM p_seen_reason THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'CHANGED', 'why', NULL);
  END IF;
  IF NOT core.run_stop_is_ours(v_facts->>'terminal_reason', p_not_ours) THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_CONTINUABLE', 'why', 'NOT_OURS');
  END IF;
  v_blocked := core.failed_run_blocked_internal(v_facts);
  IF v_blocked IS NULL AND NOT EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = p_run_id) THEN
    v_blocked := 'GONE';
  END IF;
  IF v_blocked IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_CONTINUABLE', 'why', v_blocked);
  END IF;
  IF (v_facts->>'failed_continues')::integer < 2 THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'CAN_CONTINUE', 'why', NULL);
  END IF;
  UPDATE core.team_reopen SET state = 'DROPPED', dropped_at = pg_catalog.clock_timestamp(), dropped_reason = 'NOT_CONTINUABLE'
  WHERE run_id = p_run_id AND state = 'WAITING';
  -- The whole run is the site's, as an upload's set-aside is: 0123's waiver (a set-aside's own reason stays when it came first) and the
  -- row that makes 0168's bound everything the run spent. Every person reader leaves its charges out, of every kind, with or without an
  -- attempt id, and its charges before Start; neither row goes with the debate.
  INSERT INTO ledger.model_spend_waiver (run_id, reason) VALUES (p_run_id, 'RUN_ENDED') ON CONFLICT (run_id) DO NOTHING;
  INSERT INTO ledger.run_end_waiver (run_id) VALUES (p_run_id) ON CONFLICT (run_id) DO NOTHING;
  INSERT INTO core.run_end (run_id, work_item_id, ended_by, staff_id, operation_id, reason)
  VALUES (p_run_id, v_item, p_ended_by, p_staff, p_operation, p_reason);
  RETURN pg_catalog.jsonb_build_object('outcome', 'ENDED', 'why', NULL);
END
$$;

-- 6. The team's door (debateai_billing_runtime; 0242's who-may rule, as 0257's press) ---------------------------------------------
-- The press, under the list's own rule, with the team tools open (the API hands the independent alert): one of the team's five reasons.
-- A press that ended the debate has its audit row, 0085's change (GRANT) by the staff member who pressed (the actor, never the Owner in a
-- member's place), reason SECURITY_RESPONSE, reference "failed-run-end:<run>", checked to stand before the press is answered; a refused
-- press writes nothing.
CREATE OR REPLACE FUNCTION staff.end_failed_run(p_context jsonb, p_token text, p_run_id uuid, p_seen_reason text, p_not_ours text[],
  p_reason text, p_operation uuid, p_alert jsonb, p_offered boolean)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_staff uuid := (p_context->>'staffId')::uuid; v_user uuid := (p_context->>'userId')::uuid; v_access text; v_ended jsonb;
BEGIN
 IF p_run_id IS NULL OR p_seen_reason IS NULL OR p_not_ours IS NULL OR p_operation IS NULL
   OR p_reason IS NULL OR p_reason NOT IN ('NO_FIX','RECORD_BROKEN','MODEL_GONE','SETTINGS_GONE','TEAM_DECISION') THEN
  RAISE EXCEPTION 'FAILED_RUN_END_INVALID';
 END IF;
 v_access := staff.ai_work_access_internal(p_context, p_token);
 IF v_access IS NULL OR (v_access = 'READER' AND p_offered IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 IF p_alert IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='STAFF_ALERT_UNAVAILABLE'; END IF;
 v_ended := core.end_failed_run_internal(p_run_id, p_seen_reason, p_not_ours, p_reason, 'TEAM', p_operation, v_staff);
 IF v_ended->>'outcome' = 'ENDED' THEN
  PERFORM staff.record_mutation(p_operation, 'GRANT', v_staff, v_staff,
   jsonb_build_object('code', 'SECURITY_RESPONSE', 'ticketRef', 'failed-run-end:' || p_run_id::text), v_user, p_alert,
   jsonb_build_array(v_staff, p_run_id, p_operation, 'ENDED', p_reason));
  IF NOT EXISTS (SELECT 1 FROM staff.audit_event AS audit WHERE audit.operation_id = p_operation AND audit.actor_staff_id = v_staff
    AND audit.ticket_ref = 'failed-run-end:' || p_run_id::text) THEN
   RAISE EXCEPTION 'FAILED_RUN_END_NOT_AUDITED';
  END IF;
 END IF;
 IF staff.ai_work_access_internal(p_context, p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID'; END IF;
 RETURN v_ended;
END $$;

-- 7. The ends by themselves (the API's sweep, the cross-account marker) -------------------------------------------------------------
-- Every debate or dig that still waits for the team (its newest work item FAILED, a stop ours by core.run_stop_is_ours with the API's
-- lists as p_not_ours, 0257's rule finds nothing else in the way, its person's two Continues failed, not ended) and either whose fifth
-- team Reopen of that work item failed (five presses REOPENED it and it failed after the last: FIFTH_REOPEN), or whose work item failed
-- more than 12 months ago with no failure row younger, the rows 0257's retire sweep deletes (YEAR): at most p_limit (1 to 100), each
-- ended exactly as a press would, with no member, and its team alarm row (0258's core.record_team_alarm, FAILED_RUN_ENDED_BY_ITSELF,
-- source API) written in the same transaction, so the alarm is never lost. The API calls it before each retire, so no debate loses its
-- rows still waiting. A debate with no failure row is never ended by the year. [{run_id, ended_by, reason}] of those ended now. Ids and
-- codes only.
CREATE OR REPLACE FUNCTION core.end_waiting_runs(p_limit integer, p_not_ours text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_candidate record;
  v_ended jsonb;
  v_listed jsonb := '[]'::jsonb;
  v_reason text;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_not_ours IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FAILED_RUN_END_INVALID';
  END IF;
  FOR v_candidate IN
    SELECT due.run_id, due.ended_by, known.facts->>'terminal_reason' AS seen_reason
    FROM (SELECT timed.run_id, timed.ended_by FROM (
      SELECT newest.run_id,
        CASE WHEN (SELECT pg_catalog.count(*) FROM core.team_reopen AS press WHERE press.work_item_id = newest.work_item_id
            AND press.state = 'REOPENED') >= 5
          AND newest.failed_at > (SELECT pg_catalog.max(press.reopened_at) FROM core.team_reopen AS press
            WHERE press.work_item_id = newest.work_item_id AND press.state = 'REOPENED') THEN 'FIFTH_REOPEN'
        WHEN EXISTS (SELECT 1 FROM core.run_failure AS failure WHERE failure.run_id = newest.run_id)
          AND NOT EXISTS (SELECT 1 FROM core.run_failure AS failure WHERE failure.run_id = newest.run_id
            AND failure.failed_at >= pg_catalog.clock_timestamp() - interval '12 months') THEN 'YEAR' END AS ended_by
      FROM (
        SELECT DISTINCT ON (item.run_id) item.run_id, item.work_item_id, item.state, item.failed_at
        FROM core.work_item AS item
        WHERE item.run_id IN (SELECT reopen.run_id FROM core.work_item_reopen AS reopen GROUP BY reopen.run_id, reopen.work_item_id
          HAVING pg_catalog.count(*) >= 2)
        ORDER BY item.run_id, item.created_at_seq DESC
      ) AS newest
      WHERE newest.state = 'FAILED'
        AND NOT EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.run_id = newest.run_id)
        AND EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = newest.run_id)
    ) AS timed WHERE timed.ended_by IS NOT NULL) AS due
      CROSS JOIN LATERAL (SELECT core.failed_run_facts_internal(due.run_id) AS facts) AS known
    WHERE known.facts IS NOT NULL
      AND core.run_stop_is_ours(known.facts->>'terminal_reason', p_not_ours)
      AND core.failed_run_blocked_internal(known.facts) IS NULL
      AND (known.facts->>'failed_continues')::integer >= 2
    ORDER BY due.run_id
    LIMIT p_limit
  LOOP
    v_reason := CASE v_candidate.ended_by WHEN 'FIFTH_REOPEN' THEN 'FIFTH_REOPEN_FAILED' ELSE 'WAITED_A_YEAR' END;
    v_ended := core.end_failed_run_internal(v_candidate.run_id, v_candidate.seen_reason, p_not_ours, v_reason, v_candidate.ended_by, NULL, NULL);
    IF v_ended->>'outcome' = 'ENDED' THEN
      PERFORM core.record_team_alarm('FAILED_RUN_ENDED_BY_ITSELF', v_candidate.run_id, pg_catalog.jsonb_build_object('runId',
        v_candidate.run_id::text, 'endedBy', v_candidate.ended_by, 'reason', v_reason), 'API');
      v_listed := v_listed || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('run_id', v_candidate.run_id,
        'ended_by', v_candidate.ended_by, 'reason', v_reason));
    END IF;
  END LOOP;
  RETURN v_listed;
END
$$;

-- 8. The email that it cannot be continued (the API's sweep, the cross-account marker) ------------------------------------------------
-- Claims at most p_limit (1 to 100) ticks whose debate or dig was ended, still the live private debate of the tick's account, whose next
-- try is due, each for 15 minutes, as 0257's claim does; 0257's identity.read_finished_mail reads each under its claim (an account that
-- is not active: nothing) and identity.complete_finished_mail settles it, so it is sent once. A deleted debate's tick went with it.
CREATE OR REPLACE FUNCTION identity.claim_ended_mails(p_limit integer)
RETURNS TABLE(wish_id uuid, claim_token uuid, attempts integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='FINISHED_MAIL_LIMIT_INVALID'; END IF;
  RETURN QUERY WITH picked AS (
    SELECT candidate.wish_id FROM identity.finished_mail_wish AS candidate
    WHERE candidate.outcome IS NULL AND candidate.next_try_at <= pg_catalog.clock_timestamp()
      AND (candidate.claim_expires_at IS NULL OR candidate.claim_expires_at <= pg_catalog.clock_timestamp())
      AND EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.run_id = candidate.run_id)
      AND identity.web_evidence_run_owner(candidate.run_id) IS NOT DISTINCT FROM candidate.owner_ref
    ORDER BY candidate.next_try_at, candidate.wish_id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ) UPDATE identity.finished_mail_wish AS wish SET claim_token = pg_catalog.gen_random_uuid(),
      claim_expires_at = pg_catalog.clock_timestamp() + interval '15 minutes'
    FROM picked WHERE wish.wish_id = picked.wish_id RETURNING wish.wish_id, wish.claim_token, wish.attempts;
END
$$;

-- 9. The person's read (debateai_billing_runtime, the request login inside the person's own request) ----------------------------------
-- Whether the person's own debate or dig was ended, and whether their account is closing (an erasure requested and not cancelled, as
-- 0257's facts read it): null when the connection is not this owner's, or the debate is not theirs (its latest owner). Flags only.
CREATE OR REPLACE FUNCTION core.read_failed_run_end(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p_owner_ref IS NULL OR p_run_id IS NULL OR NOT identity.request_owner_matches(p_owner_ref)
      OR (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1)
        IS DISTINCT FROM p_owner_ref THEN NULL
    ELSE pg_catalog.jsonb_build_object(
      'ended', EXISTS (SELECT 1 FROM core.run_end AS ended WHERE ended.run_id = p_run_id),
      'account_closing', EXISTS (SELECT 1 FROM identity."user" AS identity_user
        JOIN identity.account_erasure_request AS closing ON closing.user_id = identity_user.user_id AND closing.cancelled_at IS NULL
        WHERE identity_user.owner_ref = p_owner_ref)) END
$$;

-- 9a. The person's data export (the export worker, behind 0128's lease gate) ------------------------------------------------------
-- The leased export's account (0128's gate refuses a wrong worker or lease): each end of a debate or dig of the account (its latest
-- owner), oldest first, and an empty list when there is none. Which one, when, by the team or by itself, and the reason's code. Never the
-- staff member or the audit operation.
CREATE OR REPLACE FUNCTION identity.read_data_export_run_ends(p_export_id uuid, p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_user uuid;
  v_owner_ref uuid;
BEGIN
  v_user := identity.data_export_lease_user(p_export_id, p_worker);
  SELECT identity_user.owner_ref INTO v_owner_ref FROM identity."user" AS identity_user WHERE identity_user.user_id = v_user;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', ended.run_id, 'ended_at', ended.ended_at,
      'ended_by', ended.ended_by, 'reason', ended.reason) ORDER BY ended.ended_at, ended.run_id)
    FROM core.run_end AS ended
    WHERE (SELECT event.owner_ref FROM core.run_ownership_event AS event WHERE event.run_id = ended.run_id ORDER BY event.at_seq DESC LIMIT 1)
      = v_owner_ref), '[]'::jsonb);
END
$$;

-- 10. One owner, and what it must be able to do ----------------------------------------------------------------------------------
-- The owner of 0254's failure rows, which owns 0257's tables and inner functions, takes core.run_end and every new function but the staff
-- door, so the end runs as the role that owns the presses, the ticks and 0257's facts; ledger.run_end_waiver takes the owner of 0123's
-- waiver, beside which it is read. The step refuses to apply (FAILED_RUN_END_OWNER_UNABLE, naming each missing right) where that owner
-- could not do what the end does (write 0123's waiver and the give-back row, hold the work item, read the secrets, the accounts and the
-- presses, call the rules it calls, write 0258's alarm), or where the owners of the restated 0168 functions could not read what they read
-- now: a server with separate roles fails here, not at the first press.
-- n1: reviewed gives only the two new tables and the seven new functions their owners and checks what those owners and the restated functions' owners may use; touches no earlier object
DO $failed_run_end_owner$
DECLARE
  v_owner name;
  v_name text;
  v_missing text[];
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'core.run_failure'::regclass;
  EXECUTE pg_catalog.format('ALTER TABLE core.run_end OWNER TO %I', v_owner);
  EXECUTE pg_catalog.format('ALTER TABLE ledger.run_end_waiver OWNER TO %I',
    (SELECT pg_catalog.pg_get_userbyid(c.relowner) FROM pg_catalog.pg_class AS c WHERE c.oid = 'ledger.model_spend_waiver'::regclass));
  FOREACH v_name IN ARRAY ARRAY['core.guard_run_end()',
    'core.end_failed_run_internal(uuid,text,text[],text,text,uuid,uuid)', 'core.end_waiting_runs(integer,text[])',
    'identity.claim_ended_mails(integer)', 'core.read_failed_run_end(uuid,uuid)', 'identity.read_data_export_run_ends(uuid,uuid)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  -- Each right that is missing is named in the refusal's detail, so the upload says what to fix.
  SELECT pg_catalog.array_agg(need.what ORDER BY need.what) INTO v_missing FROM (VALUES
    ('INSERT ledger.model_spend_waiver', pg_catalog.has_table_privilege(v_owner, 'ledger.model_spend_waiver', 'INSERT')),
    ('INSERT ledger.run_end_waiver', pg_catalog.has_table_privilege(v_owner, 'ledger.run_end_waiver', 'INSERT')),
    ('EXECUTE core.record_team_alarm', pg_catalog.has_function_privilege(v_owner, 'core.record_team_alarm(text,uuid,jsonb,text)', 'EXECUTE')),
    ('SELECT,UPDATE core.work_item', pg_catalog.has_table_privilege(v_owner, 'core.work_item', 'SELECT,UPDATE')),
    ('SELECT core.work_item_reopen', pg_catalog.has_table_privilege(v_owner, 'core.work_item_reopen', 'SELECT')),
    ('SELECT,UPDATE core.team_reopen', pg_catalog.has_table_privilege(v_owner, 'core.team_reopen', 'SELECT,UPDATE')),
    ('SELECT core.run_failure', pg_catalog.has_table_privilege(v_owner, 'core.run_failure', 'SELECT')),
    ('SELECT,UPDATE identity.finished_mail_wish', pg_catalog.has_table_privilege(v_owner, 'identity.finished_mail_wish', 'SELECT,UPDATE')),
    ('SELECT,REFERENCES core.run_content_attestation_secret', pg_catalog.has_table_privilege(v_owner, 'core.run_content_attestation_secret', 'SELECT,REFERENCES')),
    ('SELECT core.run_ownership_event', pg_catalog.has_table_privilege(v_owner, 'core.run_ownership_event', 'SELECT')),
    ('SELECT identity.user', pg_catalog.has_table_privilege(v_owner, 'identity."user"', 'SELECT')),
    ('SELECT identity.account_erasure_request', pg_catalog.has_table_privilege(v_owner, 'identity.account_erasure_request', 'SELECT')),
    ('EXECUTE core.failed_run_facts_internal', pg_catalog.has_function_privilege(v_owner, 'core.failed_run_facts_internal(uuid)', 'EXECUTE')),
    ('EXECUTE core.failed_run_blocked_internal', pg_catalog.has_function_privilege(v_owner, 'core.failed_run_blocked_internal(jsonb)', 'EXECUTE')),
    ('EXECUTE core.run_stop_is_ours', pg_catalog.has_function_privilege(v_owner, 'core.run_stop_is_ours(text,text[])', 'EXECUTE')),
    ('EXECUTE identity.web_evidence_run_owner', pg_catalog.has_function_privilege(v_owner, 'identity.web_evidence_run_owner(uuid)', 'EXECUTE')),
    ('EXECUTE identity.request_owner_matches', pg_catalog.has_function_privilege(v_owner, 'identity.request_owner_matches(uuid)', 'EXECUTE')),
    ('EXECUTE identity.data_export_lease_user', pg_catalog.has_function_privilege(v_owner, 'identity.data_export_lease_user(uuid,uuid)', 'EXECUTE')),
    ('SELECT core.run_end by core.continue_failed_run', pg_catalog.has_table_privilege((SELECT pg_catalog.pg_get_userbyid(p.proowner)
      FROM pg_catalog.pg_proc AS p WHERE p.oid = 'core.continue_failed_run(uuid,uuid,text,bigint)'::regprocedure), 'core.run_end', 'SELECT')),
    ('SELECT ledger.run_end_waiver by ledger.spend_waived_until', pg_catalog.has_table_privilege((SELECT pg_catalog.pg_get_userbyid(p.proowner)
      FROM pg_catalog.pg_proc AS p WHERE p.oid = 'ledger.spend_waived_until(uuid)'::regprocedure), 'ledger.run_end_waiver', 'SELECT')),
    ('USAGE core by debateai_runtime', pg_catalog.has_schema_privilege('debateai_runtime', 'core', 'USAGE')),
    ('USAGE core by debateai_billing_runtime', pg_catalog.has_schema_privilege('debateai_billing_runtime', 'core', 'USAGE'))
  ) AS need(what, held) WHERE NOT need.held;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='FAILED_RUN_END_OWNER_UNABLE', DETAIL=pg_catalog.array_to_string(v_missing, '; ');
  END IF;
END
$failed_run_end_owner$;

-- 11. Owners and grants --------------------------------------------------------------------------------------------------------
-- The door belongs to the staff owner, as 0257's do; only the new objects get grants. The restated functions keep theirs.
ALTER FUNCTION staff.end_failed_run(jsonb,text,uuid,text,text[],text,uuid,jsonb,boolean) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON core.run_end, ledger.run_end_waiver
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION core.guard_run_end(), core.end_failed_run_internal(uuid,text,text[],text,text,uuid,uuid), core.end_waiting_runs(integer,text[]),
  identity.claim_ended_mails(integer), core.read_failed_run_end(uuid,uuid), identity.read_data_export_run_ends(uuid,uuid),
  staff.end_failed_run(jsonb,text,uuid,text,text[],text,uuid,jsonb,boolean)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
-- The team's door, on the API's billing role; its body to the door's owner.
GRANT EXECUTE ON FUNCTION staff.end_failed_run(jsonb,text,uuid,text,text[],text,uuid,jsonb,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION core.end_failed_run_internal(uuid,text,text[],text,text,uuid,uuid) TO debateai_staff_security_owner;
-- The person's read, on the API's request login inside the person's own request.
GRANT EXECUTE ON FUNCTION core.read_failed_run_end(uuid,uuid) TO debateai_billing_runtime;
-- The API's sweeps, on its system login outside any request.
GRANT EXECUTE ON FUNCTION core.end_waiting_runs(integer,text[]) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.claim_ended_mails(integer) TO debateai_rls_all_accounts;
-- The account's export, behind 0128's lease gate.
GRANT EXECUTE ON FUNCTION identity.read_data_export_run_ends(uuid,uuid) TO debateai_data_export_worker;

-- 12. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ------------------------------------------------------------------
DO $failed_run_end_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  IF pg_catalog.to_regclass('core.run_end') IS NULL
    OR (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = 'core.run_end'::regclass)
    OR (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'core.run_end'::regclass)
      IS DISTINCT FROM (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'core.run_failure'::regclass)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'core.run_end'::regclass AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'core.run_end'::regclass AND t.tgname = 'guard_run_end'
      AND NOT t.tgisinternal AND t.tgenabled = 'O')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'core.run_end'::regclass AND k.contype = 'f'
      AND k.confrelid = 'core.run_content_attestation_secret'::regclass AND k.confdeltype = 'c') THEN
    RAISE EXCEPTION 'FAILED_RUN_END_CONTRACT table';
  END IF;
  IF pg_catalog.to_regclass('ledger.run_end_waiver') IS NULL
    OR (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = 'ledger.run_end_waiver'::regclass)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'ledger.run_end_waiver'::regclass AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'ledger.run_end_waiver'::regclass AND t.tgname = 'reject_mutation'
      AND NOT t.tgisinternal AND t.tgenabled = 'O')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'ledger.run_end_waiver'::regclass AND k.contype = 'f')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'ledger.model_spend_waiver'::regclass
      AND k.conname = 'model_spend_waiver_reason_closed' AND k.convalidated AND pg_catalog.pg_get_constraintdef(k.oid) LIKE '%RUN_ENDED%'
      AND pg_catalog.pg_get_constraintdef(k.oid) LIKE '%RELEASE_NOT_SERVED%') THEN
    RAISE EXCEPTION 'FAILED_RUN_END_CONTRACT give-back';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
    'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
    IF pg_catalog.has_table_privilege(v_role, 'core.run_end', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR pg_catalog.has_table_privilege(v_role, 'ledger.run_end_waiver', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'FAILED_RUN_END_CONTRACT table privilege %', v_role;
    END IF;
  END LOOP;
  -- Each restated function reads what it reads now: the ends, or (the bound) the give-back row.
  FOREACH v_name IN ARRAY ARRAY['core.continue_failed_run(uuid,uuid,text,bigint)', 'core.failed_run_facts_internal(uuid)',
    'core.failed_tasks_list_internal(integer)', 'core.reopen_failed_run_internal(uuid,text,uuid,uuid,boolean,timestamp with time zone,text,bigint,boolean)',
    'ledger.spend_waived_until(uuid)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name) AND p.prosecdef
        AND p.proconfig = '{search_path=pg_catalog}'::text[] AND pg_catalog.pg_get_functiondef(p.oid)
          LIKE CASE WHEN v_name LIKE 'ledger.%' THEN '%FROM ledger.run_end_waiver AS ended WHERE ended.run_id%'
            ELSE '%FROM core.run_end AS ended WHERE ended.run_id%' END) THEN
      RAISE EXCEPTION 'FAILED_RUN_END_CONTRACT restated %', v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['core.guard_run_end()', 'core.end_failed_run_internal(uuid,text,text[],text,text,uuid,uuid)',
    'core.end_waiting_runs(integer,text[])', 'identity.claim_ended_mails(integer)', 'core.read_failed_run_end(uuid,uuid)',
    'identity.read_data_export_run_ends(uuid,uuid)', 'staff.end_failed_run(jsonb,text,uuid,text,text[],text,uuid,jsonb,boolean)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]
        AND (v_name NOT LIKE 'staff.%' OR pg_catalog.pg_get_userbyid(p.proowner) = 'debateai_staff_security_owner')) THEN
      RAISE EXCEPTION 'FAILED_RUN_END_CONTRACT definers %', v_name;
    END IF;
    -- At most one of the seven roles may call each: the API's role the door and the person's read, the marker the two sweeps, the
    -- export worker its reader; the guard and the end's body are the other functions' own.
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (v_role = CASE v_name
          WHEN 'staff.end_failed_run(jsonb,text,uuid,text,text[],text,uuid,jsonb,boolean)' THEN 'debateai_billing_runtime'
          WHEN 'core.read_failed_run_end(uuid,uuid)' THEN 'debateai_billing_runtime'
          WHEN 'core.end_waiting_runs(integer,text[])' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.claim_ended_mails(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.read_data_export_run_ends(uuid,uuid)' THEN 'debateai_data_export_worker'
          ELSE '' END) THEN
        RAISE EXCEPTION 'FAILED_RUN_END_CONTRACT privileges % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner', 'core.end_failed_run_internal(uuid,text,text[],text,text,uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAILED_RUN_END_CONTRACT door body';
  END IF;
END
$failed_run_end_contract$;
